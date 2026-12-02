use super::answer::{check_places, in_repo};
use super::candidates::usable;
use super::runner_phase::{listed, short};
use crate::ledger::{Check, Evidence, Method};
use serde_json::{json, Value};
use std::path::Path;

const HARDENING_MAX: usize = 20;

pub(super) struct Hunted {
    pub(super) ledger: Vec<Value>,
    pub(super) candidates: Vec<Value>,
}

fn distinct(items: impl Iterator<Item = String>) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    for item in items {
        if !item.is_empty() && !kept.contains(&item) {
            kept.push(item);
        }
    }
    kept
}

fn candidates_of(repo: &Path, answer: &Value) -> Result<Vec<Value>, String> {
    let list = answer["candidates"].as_array().ok_or("candidates must be a list, empty when there is none")?;
    for record in list {
        let fingerprint = record["fingerprint"].as_str().filter(|print| usable(print));
        let fingerprint = fingerprint.ok_or("every candidate needs a fingerprint of letters, digits and ._:/@+- only")?;
        if !matches!(record["proposed_verdict"].as_str(), Some("confirmed" | "needs_validation")) {
            return Err(format!("candidate {fingerprint}: proposed_verdict must be confirmed or needs_validation"));
        }
        if record["trace"].as_array().is_none_or(Vec::is_empty) {
            return Err(format!("candidate {fingerprint} needs a trace of repository files and lines"));
        }
        check_places(repo, record).map_err(|why| format!("candidate {fingerprint}: {why}"))?;
    }
    Ok(list.clone())
}

fn check_of(repo: &Path, owner: &str, check: &Value) -> Result<Check, String> {
    let paths = distinct(listed(check, "reviewed_paths").map(|path| path.trim_start_matches("./").trim_end_matches('/').to_string()));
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

fn fill(repo: &Path, owner: &str, entry: &Value, candidates: &[Value], unit: &mut Value) -> Result<(), String> {
    let checks = entry["checks"].as_array().filter(|list| !list.is_empty()).ok_or("it needs at least one check")?;
    let evidence = Evidence { checks: checks.iter().map(|check| check_of(repo, owner, check)).collect::<Result<_, _>>()? };
    let fingerprints = distinct(listed(entry, "candidate_fingerprints").map(str::to_string));
    let unresolved = distinct(listed(entry, "unresolved").map(short));
    let status = match entry["disposition"].as_str() {
        Some("covered") if fingerprints.is_empty() && unresolved.is_empty() => "covered",
        Some("covered") => return Err("a covered unit has no candidate_fingerprints and nothing unresolved".to_string()),
        Some("blocked") if fingerprints.is_empty() && !unresolved.is_empty() => "blocked",
        Some("blocked") => return Err("a blocked unit names what is unresolved and has no candidate_fingerprints".to_string()),
        Some("candidate") if !fingerprints.is_empty() => "candidate",
        Some("candidate") => return Err("a candidate unit lists its candidate_fingerprints".to_string()),
        _ => return Err("disposition must be covered, candidate or blocked".to_string()),
    };
    if let Some(print) = fingerprints.iter().find(|print| !candidates.iter().any(|record| record["fingerprint"] == print.as_str())) {
        return Err(format!("fingerprint {print} has no record in candidates"));
    }
    unit["status"] = json!(status);
    unit["agent_id"] = json!(owner);
    unit["reviewed_paths"] = json!(evidence.reviewed_paths());
    unit["local_checks"] = json!(evidence.checks);
    unit["result_fingerprints"] = json!(fingerprints);
    unit["unresolved"] = json!(unresolved);
    Ok(())
}

pub(super) fn read_hunt_answer(
    repo: &Path,
    owner: &str,
    asked: &[(String, String)],
    ledger: &[Value],
    answer: &Value,
) -> Result<Hunted, String> {
    let entries = answer["units"].as_array().ok_or("units must be a list")?;
    let ids: Vec<&str> = asked.iter().map(|(short, _)| short.as_str()).collect();
    let mut seen: Vec<&str> = Vec::new();
    for entry in entries {
        let id = entry["coverage_id"].as_str().unwrap_or_default();
        if !ids.contains(&id) {
            return Err(format!("\"{id}\" is not one of your coverage IDs, which are {}", ids.join(", ")));
        }
        if seen.contains(&id) {
            return Err(format!("{id} has two entries in units"));
        }
        seen.push(id);
    }
    if let Some(missing) = ids.iter().find(|id| !seen.contains(id)) {
        return Err(format!("units has no entry for {missing}"));
    }
    let candidates = candidates_of(repo, answer)?;
    let mut ledger = ledger.to_vec();
    let hardening = distinct(listed(answer, "hardening").map(short));
    for (at, (short_id, coverage_id)) in asked.iter().enumerate() {
        let Some(unit) = ledger.iter_mut().find(|unit| unit["coverage_id"] == coverage_id.as_str()) else {
            continue;
        };
        let Some(entry) = entries.iter().find(|entry| entry["coverage_id"] == short_id.as_str()) else {
            continue;
        };
        fill(repo, owner, entry, &candidates, unit).map_err(|why| format!("unit {short_id}: {why}"))?;
        if at == 0 && !hardening.is_empty() {
            let notes = distinct(listed(unit, "hardening").map(str::to_string).chain(hardening.iter().take(HARDENING_MAX).cloned()));
            unit["hardening"] = json!(notes);
        }
    }
    Ok(Hunted { ledger, candidates })
}
