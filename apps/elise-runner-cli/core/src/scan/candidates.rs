use super::checks::CheckFailure;
use super::fixes::agent_text;
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

pub(super) const WRITTEN_FILE: &str = "candidates.json";
pub(super) const KEPT_FILE: &str = "hunt-candidates.json";

pub(super) const HUNT_NOTE: &str = " Also write every candidate your hunters returned to candidates.json in the output directory: a JSON array in which each entry is the hunter's candidate record exactly as it was returned, with its fingerprint and proposed_verdict. Write [] when there is none. The app has each candidate checked after this run.";

fn records_in(text: &str) -> Option<Vec<Value>> {
    let list = match serde_json::from_str::<Value>(text).ok()? {
        Value::Array(list) => list,
        Value::Object(mut map) => match map.remove("candidates") {
            Some(Value::Array(list)) => list,
            _ => return None,
        },
        _ => return None,
    };
    list.iter().all(|record| record["fingerprint"].is_string()).then_some(list)
}

fn kept(out: &Path) -> Vec<Value> {
    agent_text(&out.join(KEPT_FILE)).and_then(|text| records_in(&text)).unwrap_or_default()
}

pub(super) fn keep_candidates(work: &Path) -> Result<(), CheckFailure> {
    let out = work.join("out");
    let written = out.join(WRITTEN_FILE);
    if written.symlink_metadata().is_err() {
        return Ok(());
    }
    let Some(more) = agent_text(&written).and_then(|text| records_in(&text)) else {
        return Err(CheckFailure::Content(format!(
            "{WRITTEN_FILE} did not pass the check: it must be a JSON array of candidate records, each with a text fingerprint."
        )));
    };
    let mut all = kept(&out);
    for record in more {
        if !all.contains(&record) {
            all.push(record);
        }
    }
    fs::write(out.join(KEPT_FILE), Value::Array(all).to_string())
        .and_then(|()| fs::remove_file(&written))
        .map_err(|e| CheckFailure::Environment(format!("Could not keep the hunt's candidates: {e}")))
}

fn usable(fingerprint: &str) -> bool {
    fingerprint.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
        && fingerprint.chars().all(|c| c.is_ascii_alphanumeric() || "._:/@+-".contains(c))
}

pub(super) fn candidates(work: &Path, ledger: &[Value]) -> BTreeMap<String, Vec<Value>> {
    let mut found: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    for record in kept(&work.join("out")) {
        if let Some(fingerprint) = record["fingerprint"].as_str().filter(|print| usable(print)) {
            found.entry(fingerprint.to_string()).or_default().push(record.clone());
        }
    }
    let held = ledger
        .iter()
        .filter(|unit| unit["status"] == "candidate")
        .flat_map(|unit| unit["result_fingerprints"].as_array().into_iter().flatten().filter_map(Value::as_str));
    for fingerprint in held.filter(|print| usable(print)) {
        found.entry(fingerprint.to_string()).or_default();
    }
    found
}
