use super::files::agent_text;
use super::merge::match_key;
use super::runner_phase::write_out;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;

pub(super) const KEPT_FILE: &str = "hunt-candidates.json";

fn kept(out: &Path) -> Vec<Value> {
    agent_text(&out.join(KEPT_FILE)).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

pub(super) fn kept_so_far(work: &Path) -> Vec<Value> {
    kept(&work.join("out"))
}

pub(super) fn is_kept_in(kept: &[Value], record: &Value) -> bool {
    let place = match_key(&record["identity"]);
    kept.iter().any(|known| known["fingerprint"] == record["fingerprint"] && match_key(&known["identity"]) == place)
}

pub(super) fn keep_candidates(work: &Path, more: Vec<Value>) -> Result<(), String> {
    let mut all = kept(&work.join("out"));
    for record in more {
        if !all.contains(&record) {
            all.push(record);
        }
    }
    crate::trace::report_found(all.len());
    write_out(work, KEPT_FILE, &Value::Array(all))
}

pub(super) fn found_briefly(work: &Path) -> Vec<String> {
    let brief = |record: &Value| {
        let sink = record["trace"].as_array().and_then(|trace| trace.last()).cloned().unwrap_or_default();
        json!({ "fingerprint": record["fingerprint"], "class": record["class"], "file": sink["file"], "line": sink["line"], "why": record["title"] })
            .to_string()
    };
    kept(&work.join("out")).iter().map(brief).collect()
}

pub(super) fn usable(fingerprint: &str) -> bool {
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
