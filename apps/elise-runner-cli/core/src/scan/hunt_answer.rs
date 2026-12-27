use super::answer::{check_places, clean_places, distinct, from_the_root, in_repo, Refusals};
use super::candidates::usable;
use super::identity::identity_of;
use super::leads::record_of;
use super::runner_phase::{listed, short, NOT_CHECKED};
use crate::ledger::{defer_planned, Check, Evidence, Method};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;

const HARDENING_MAX: usize = 20;

pub(super) struct Hunted {
    pub(super) ledger: Vec<Value>,
    pub(super) candidates: Vec<Value>,
    pub(super) uncovered: Vec<Value>,
    pub(super) refused: Vec<String>,
    pub(super) again: Vec<(String, String)>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Uncovered {
    surface: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    boundary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    subsystem: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    attack_class: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    lifecycle: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    starting_paths: Vec<String>,
    reason: String,
}

fn candidate_of(repo: &Path, record: &mut Value) -> Result<(), String> {
    if record.get("trace").is_none() {
        *record = record_of(repo, record)?;
        return Ok(());
    }
    clean_places(repo, record);
    let fingerprint = record["fingerprint"].as_str().filter(|print| usable(print));
    let fingerprint = fingerprint.ok_or("every candidate needs a fingerprint of letters, digits and ._:/@+- only")?;
    if !matches!(record["proposed_verdict"].as_str(), Some("confirmed" | "needs_validation")) {
        return Err(format!("candidate {fingerprint}: proposed_verdict must be confirmed or needs_validation"));
    }
    if record["trace"].as_array().is_none_or(Vec::is_empty) {
        return Err(format!("candidate {fingerprint} needs a trace of repository files and lines"));
    }
    check_places(repo, record).map_err(|why| format!("candidate {fingerprint}: {why}"))?;
    let identity = identity_of(repo, record).map_err(|why| format!("candidate {fingerprint}: {why}"))?;
    record["identity"] = identity.to_json();
    Ok(())
}

#[derive(Default)]
struct Candidates {
    good: Vec<Value>,
    lost: Vec<(String, String)>,
    unnamed: Vec<String>,
}

fn candidates_of(repo: &Path, answer: &Value) -> Result<Candidates, String> {
    let list = answer["candidates"].as_array().ok_or("candidates must be a list, empty when there is none")?;
    let mut found = Candidates::default();
    let mut bad = Vec::new();
    for record in list {
        let mut record = record.clone();
        match candidate_of(repo, &mut record) {
            Ok(()) => found.good.push(record),
            Err(why) => bad.push((record["fingerprint"].as_str().map(str::to_string), why)),
        }
    }
    for (print, why) in bad {
        match print.filter(|print| !found.good.iter().any(|record| record["fingerprint"] == print.as_str())) {
            Some(print) => found.lost.push((print, why)),
            None => found.unnamed.push(why),
        }
    }
    Ok(found)
}

fn uncovered_of(answer: &Value, refusals: &mut Refusals) -> Result<Vec<Value>, String> {
    let list = match &answer["uncovered"] {
        Value::Null => return Ok(Vec::new()),
        Value::Array(list) => list,
        _ => return refusals.refuse("uncovered must be a list".to_string()).map(|()| Vec::new()),
    };
    let mut kept = Vec::new();
    for (at, entry) in list.iter().enumerate() {
        let parsed = serde_json::from_value::<Uncovered>(entry.clone())
            .map_err(|e| e.to_string())
            .and_then(|parsed| serde_json::to_value(parsed).map_err(|e| e.to_string()));
        match parsed {
            Ok(parsed) => kept.push(parsed),
            Err(why) => refusals.refuse(format!("uncovered[{at}]: {why}"))?,
        }
    }
    Ok(kept)
}

fn check_of(repo: &Path, owner: &str, check: &Value) -> Result<Check, String> {
    let paths = distinct(listed(check, "reviewed_paths").map(|path| from_the_root(path).to_string()));
    if paths.is_empty() {
        return Err("every check needs reviewed_paths".to_string());
    }
    if let Some(path) = paths.iter().find(|path| in_repo(repo, path).is_none()) {
        return Err(format!("{path} is not a file or folder of the repository. Write paths from the repository's root."));
    }
    let said = |field: &str| Some(short(check[field].as_str().unwrap_or_default())).filter(|text| !text.is_empty());
    let (Some(invariant), Some(result)) = (said("invariant"), said("result")) else {
        return Err("every check needs an invariant and a result".to_string());
    };
    Ok(Check { agent_id: owner.to_string(), reviewed_paths: paths, invariant, method: Method::Source, result, artifact: None })
}

fn fill(repo: &Path, owner: &str, entry: &Value, lost: &[String], known: &[String], unit: &mut Value) -> Result<(), String> {
    let checks = match entry.get("checks") {
        None => std::slice::from_ref(entry),
        Some(checks) => checks.as_array().filter(|list| !list.is_empty()).ok_or("it needs at least one check")?.as_slice(),
    };
    let evidence = Evidence { checks: checks.iter().map(|check| check_of(repo, owner, check)).collect::<Result<_, _>>()? };
    let named = distinct(listed(entry, "candidate_fingerprints").map(str::to_string));
    let (dropped, fingerprints): (Vec<String>, Vec<String>) = named.into_iter().partition(|print| lost.contains(print));
    let mut unresolved = distinct(listed(entry, "unresolved").map(short));
    let status = match entry["disposition"].as_str() {
        Some("covered") if fingerprints.is_empty() && dropped.is_empty() && unresolved.is_empty() => "covered",
        Some("covered") => return Err("a covered unit has no candidate_fingerprints and nothing unresolved".to_string()),
        Some("blocked") if fingerprints.is_empty() && dropped.is_empty() && !unresolved.is_empty() => "blocked",
        Some("blocked") => return Err("a blocked unit names what is unresolved and has no candidate_fingerprints".to_string()),
        Some("candidate") if !fingerprints.is_empty() => "candidate",
        Some("candidate") => return Err("a candidate unit lists its candidate_fingerprints".to_string()),
        _ => return Err("disposition must be covered, candidate or blocked".to_string()),
    };
    if let Some(print) = fingerprints.iter().find(|print| !known.contains(print)) {
        return Err(format!("fingerprint {print} has no record in candidates"));
    }
    unresolved.extend(dropped.iter().map(|print| short(&format!("{NOT_CHECKED}: candidate {print} was refused"))));
    unit["status"] = json!(status);
    unit["agent_id"] = json!(owner);
    unit["reviewed_paths"] = json!(evidence.reviewed_paths());
    unit["local_checks"] = json!(evidence.checks);
    unit["result_fingerprints"] = json!(fingerprints);
    unit["unresolved"] = json!(unresolved);
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MoreCode {
    reason: String,
}

pub(super) fn more_code_asked(answer: &Value) -> Option<Result<String, String>> {
    let asked = answer.get("needs_more_code").filter(|asked| !asked.is_null())?;
    let others = ["units", "candidates", "hardening", "uncovered"];
    if others.iter().any(|field| answer.get(field).is_some()) {
        return Some(Err("answer with needs_more_code alone, or with units and candidates, not both".to_string()));
    }
    let parsed = serde_json::from_value::<MoreCode>(asked.clone()).map_err(|why| format!("needs_more_code: {why}"));
    Some(parsed.and_then(|asked| match short(&asked.reason) {
        reason if reason.is_empty() => Err("needs_more_code needs a reason".to_string()),
        reason => Ok(reason),
    }))
}

fn why_lost(entry: &Value, lost: &[(String, String)]) -> Option<String> {
    listed(entry, "candidate_fingerprints").find_map(|print| lost.iter().find(|(gone, _)| gone == print)).map(|(_, why)| why.clone())
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Try {
    First,
    Last,
}

pub(super) fn read_hunt_answer(
    repo: &Path,
    owner: &str,
    asked: &[(String, String)],
    ledger: &[Value],
    answer: &Value,
    found_before: &[String],
    this: Try,
) -> Result<Hunted, String> {
    let entries = answer["units"].as_array().ok_or("units must be a list")?;
    let ids: Vec<&str> = asked.iter().map(|(short, _)| short.as_str()).collect();
    let mut refusals = Refusals::new(true);
    let mut entry_of: HashMap<&str, &Value> = HashMap::new();
    let mut stray = Vec::new();
    for entry in entries {
        let id = entry["coverage_id"].as_str().unwrap_or_default();
        if !ids.contains(&id) {
            stray.push(format!("\"{id}\" is not one of your coverage IDs, which are {}", ids.join(", ")));
        } else if entry_of.contains_key(id) {
            stray.push(format!("{id} has two entries in units"));
        } else {
            entry_of.insert(id, entry);
        }
    }
    if this == Try::Last {
        refusals.list.append(&mut stray);
    }
    let Candidates { good, lost, unnamed } = candidates_of(repo, answer)?;
    refusals.list.extend(unnamed);
    let named = |print: &str| entry_of.values().any(|entry| listed(entry, "candidate_fingerprints").any(|held| held == print));
    refusals.list.extend(lost.iter().filter(|(print, _)| this == Try::Last || !named(print)).map(|(_, why)| why.clone()));
    let uncovered = uncovered_of(answer, &mut refusals)?;
    let own = good.iter().filter_map(|record| record["fingerprint"].as_str()).map(str::to_string);
    let known: Vec<String> = own.chain(found_before.iter().cloned()).collect();
    let gone: Vec<String> = lost.iter().map(|(print, _)| print.clone()).filter(|print| !known.contains(print)).collect();
    let mut ledger = ledger.to_vec();
    let mut again = Vec::new();
    let mut hardening = distinct(listed(answer, "hardening").map(short));
    hardening.truncate(HARDENING_MAX);
    for (short_id, coverage_id) in asked {
        let Some(unit) = ledger.iter_mut().find(|unit| unit["coverage_id"] == coverage_id.as_str()) else {
            continue;
        };
        let filled = match entry_of.get(short_id.as_str()) {
            None => Err(format!("units has no entry for {short_id}")),
            Some(entry) => match why_lost(entry, &lost).filter(|_| this == Try::First) {
                Some(why) => Err(format!("unit {short_id}: {why}")),
                None => fill(repo, owner, entry, &gone, &known, unit).map_err(|why| format!("unit {short_id}: {why}")),
            },
        };
        match filled {
            Err(why) if this == Try::First => again.push((short_id.clone(), why)),
            Err(why) => {
                let reason = short(&format!("{NOT_CHECKED}: two tries gave no usable entry. The last: {why}"));
                refusals.list.push(why);
                defer_planned(std::slice::from_mut(unit), std::slice::from_ref(coverage_id), &reason);
            }
            Ok(()) if !hardening.is_empty() => {
                unit["hardening"] = json!(distinct(listed(unit, "hardening").map(str::to_string).chain(hardening.drain(..))));
            }
            Ok(()) => {}
        }
    }
    if !again.is_empty() && again.len() == asked.len() {
        let whys = stray.into_iter().chain(again.into_iter().map(|(_, why)| why));
        return Err(distinct(whys).join(". "));
    }
    if let Some((_, why)) = again.first_mut().filter(|_| !stray.is_empty()) {
        *why = format!("{}. {why}", stray.join(". "));
    }
    Ok(Hunted { ledger, candidates: good, uncovered, refused: refusals.list, again })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_request_for_more_code_is_read_and_every_wrong_shape_of_it_is_refused() {
        let asked = more_code_asked(&json!({ "needs_more_code": { "reason": "  the guard\nis elsewhere " } }));
        assert_eq!(asked, Some(Ok("the guard is elsewhere".to_string())));
        assert_eq!(more_code_asked(&json!({ "units": [], "candidates": [] })), None);

        let wrong = [
            json!({ "needs_more_code": {} }),
            json!({ "needs_more_code": { "reason": "" } }),
            json!({ "needs_more_code": { "reason": "   " } }),
            json!({ "needs_more_code": { "reason": 5 } }),
            json!({ "needs_more_code": { "reason": "x", "files": ["a.ts"] } }),
            json!({ "needs_more_code": "x" }),
            json!({ "needs_more_code": true }),
            json!({ "needs_more_code": { "reason": "x" }, "units": [] }),
            json!({ "needs_more_code": { "reason": "x" }, "candidates": [] }),
        ];
        for answer in wrong {
            assert!(matches!(more_code_asked(&answer), Some(Err(_))), "{answer}");
        }
    }
}
