use serde_json::Value;
use std::fs;
use std::path::Path;

pub(super) fn agent_text(path: &Path) -> Option<String> {
    path.symlink_metadata().ok().filter(|found| found.is_file())?;
    fs::read_to_string(path).ok()
}

pub(super) fn fix_findings(work: &Path) {
    let path = work.join("out").join("findings.json");
    let Some(findings) = agent_text(&path).and_then(|text| serde_json::from_str::<Vec<Value>>(&text).ok()) else {
        return;
    };
    if !findings.iter().all(|finding| fingerprint_of(finding).is_some()) {
        return;
    }
    let mut fixed: Vec<Value> = Vec::with_capacity(findings.len());
    for finding in &findings {
        if !fixed.contains(finding) {
            fixed.push(finding.clone());
        }
    }
    fixed.sort_by(|a, b| fingerprint_of(a).cmp(&fingerprint_of(b)));
    if fixed == findings {
        return;
    }
    if let Ok(text) = serde_json::to_string_pretty(&fixed) {
        let _ = fs::write(&path, format!("{text}\n"));
    }
}

fn fingerprint_of(finding: &Value) -> Option<&str> {
    finding.get("fingerprint")?.as_str()
}
