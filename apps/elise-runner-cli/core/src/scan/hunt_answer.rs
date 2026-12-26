use super::answer::{check_places, clean_places, distinct, from_the_root, in_repo, Refusals};
use super::candidates::usable;
use super::identity::identity_of;
use super::runner_phase::{listed, short, NOT_CHECKED};
use crate::ledger::{defer_planned, Check, Evidence, Method};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;

const HARDENING_MAX: usize = 20;

pub(super) struct Hunted {
    pub(super) ledger: Vec<Value>,
    pub(super) candidates: Vec<Value>,
    pub(super) uncovered: Vec<Value>,
    pub(super) refused: Vec<String>,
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

fn candidates_of(repo: &Path, answer: &Value, refusals: &mut Refusals) -> Result<(Vec<Value>, Vec<String>), String> {
    let list = answer["candidates"].as_array().ok_or("candidates must be a list, empty when there is none")?;
    let (mut good, mut bad) = (Vec::new(), Vec::new());
    for record in list {
        let mut record = record.clone();
        match candidate_of(repo, &mut record) {
            Ok(()) => good.push(record),
            Err(why) => {
                refusals.refuse(why)?;
                bad.extend(record["fingerprint"].as_str().map(str::to_string));
            }
        }
    }
    bad.retain(|print| !good.iter().any(|record| record["fingerprint"] == print.as_str()));
    Ok((good, bad))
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

fn fill(repo: &Path, owner: &str, entry: &Value, lost: &[String], candidates: &[Value], unit: &mut Value) -> Result<(), String> {
    let checks = entry["checks"].as_array().filter(|list| !list.is_empty()).ok_or("it needs at least one check")?;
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
    if let Some(print) = fingerprints.iter().find(|print| !candidates.iter().any(|record| record["fingerprint"] == print.as_str())) {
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

pub(super) fn read_hunt_answer(
    repo: &Path,
    owner: &str,
    asked: &[(String, String)],
    ledger: &[Value],
    answer: &Value,
    mut refusals: Refusals,
) -> Result<Hunted, String> {
    let entries = answer["units"].as_array().ok_or("units must be a list")?;
    let ids: Vec<&str> = asked.iter().map(|(short, _)| short.as_str()).collect();
    let mut seen: Vec<&str> = Vec::new();
    for entry in entries {
        let id = entry["coverage_id"].as_str().unwrap_or_default();
        if !ids.contains(&id) {
            refusals.refuse(format!("\"{id}\" is not one of your coverage IDs, which are {}", ids.join(", ")))?;
        } else if seen.contains(&id) {
            refusals.refuse(format!("{id} has two entries in units"))?;
        }
        seen.push(id);
    }
    let (candidates, lost) = candidates_of(repo, answer, &mut refusals)?;
    let uncovered = uncovered_of(answer, &mut refusals)?;
    let mut ledger = ledger.to_vec();
    let hardening = distinct(listed(answer, "hardening").map(short));
    for (at, (short_id, coverage_id)) in asked.iter().enumerate() {
        let Some(unit) = ledger.iter_mut().find(|unit| unit["coverage_id"] == coverage_id.as_str()) else {
            continue;
        };
        let filled = match entries.iter().find(|entry| entry["coverage_id"] == short_id.as_str()) {
            Some(entry) => fill(repo, owner, entry, &lost, &candidates, unit).map_err(|why| format!("unit {short_id}: {why}")),
            None => Err(format!("units has no entry for {short_id}")),
        };
        if let Err(why) = filled {
            refusals.refuse(why.clone())?;
            let reason = short(&format!("{NOT_CHECKED}: two tries gave no usable entry. The last: {why}"));
            defer_planned(std::slice::from_mut(unit), std::slice::from_ref(coverage_id), &reason);
        } else if at == 0 && !hardening.is_empty() {
            let notes = distinct(listed(unit, "hardening").map(str::to_string).chain(hardening.iter().take(HARDENING_MAX).cloned()));
            unit["hardening"] = json!(notes);
        }
    }
    Ok(Hunted { ledger, candidates, uncovered, refused: refusals.list })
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
