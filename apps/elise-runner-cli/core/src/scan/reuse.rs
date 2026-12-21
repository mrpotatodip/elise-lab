use super::facts::decide;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

pub(super) const CHECKED_STATUSES_FILE: &str = "checked-statuses.json";

pub(super) struct Same<'a> {
    pub(super) commit: &'a str,
    pub(super) skill: &'a str,
    pub(super) model: &'a str,
    pub(super) effort: &'a str,
}

pub(super) struct Reused {
    pub(super) record: Value,
    pub(super) basis: Value,
}

#[derive(Default)]
pub(super) struct Earlier {
    scans: Vec<Value>,
}

pub(super) fn version_of(parts: &[&str]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in parts.iter().flat_map(|part| part.bytes().chain(std::iter::once(0))) {
        hash = (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

impl Earlier {
    pub(super) fn read(work: &Path) -> Earlier {
        let text = fs::read_to_string(work.join("out").join(CHECKED_STATUSES_FILE)).ok();
        let scans = text.and_then(|text| serde_json::from_str::<Value>(&text).ok()).and_then(|file| match file["scans"].clone() {
            Value::Array(scans) => Some(scans),
            _ => None,
        });
        Earlier { scans: scans.unwrap_or_default() }
    }

    pub(super) fn find(&self, repo: &Path, same: &Same<'_>, fingerprint: &str, identity: &Value) -> Option<Reused> {
        if !identity.is_object() || [same.commit, same.skill, same.model, same.effort].contains(&"") {
            return None;
        }
        let from_the_same_run =
            |scan: &&Value| scan["commit"] == same.commit && scan["model"] == same.model && scan["effort"] == same.effort;
        self.scans.iter().filter(from_the_same_run).find_map(|scan| {
            let entries = scan["entries"].as_array()?;
            entries.iter().find_map(|entry| {
                let held = entry["skill"] == same.skill && entry["identity"] == *identity;
                let status = entry["status"].as_str().filter(|_| held)?;
                let decided = decide(repo, &entry["facts"]).ok().filter(|decided| decided.status == status)?;
                if entry["row"] != decided.row {
                    return None;
                }
                let mut record = entry["record"].as_object().filter(|record| record["verdict"] == status)?.clone();
                let origin = record.get("status_reused_from").cloned().or_else(|| scan["scanId"].as_str().map(|id| json!(id)))?;
                record.insert("fingerprint".to_string(), json!(fingerprint));
                record.insert("identity".to_string(), identity.clone());
                record.insert("status_reused_from".to_string(), origin);
                let record = Value::Object(record);
                let basis = json!({
                    "fingerprint": fingerprint, "status": status, "row": decided.row, "facts": decided.facts,
                    "identity": identity, "skill": same.skill, "record": record
                });
                Some(Reused { record, basis })
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn repo(name: &str, text: &str) -> PathBuf {
        let repo = std::env::temp_dir().join(format!("elise-reuse-{name}-{}", std::process::id())).join("repo");
        let _ = fs::remove_dir_all(&repo);
        fs::create_dir_all(repo.join("src")).unwrap();
        fs::write(repo.join("src/a.ts"), text).unwrap();
        repo
    }

    const CODE: &str = "const name = req.body.name;\ndb.query(\"select \" + name);\n";

    fn identity() -> Value {
        json!({"class": "injection", "file": "src/a.ts", "function": "save"})
    }

    fn facts() -> Value {
        json!({
            "entry": {"file": "src/a.ts", "line": 1, "quote": "req.body.name"},
            "reach": {"file": "src/a.ts", "line": 2, "quote": "db.query(\"select \" + name)"},
            "guard": {"looked_for": "a check before the query", "found": null},
            "missing": null
        })
    }

    fn earlier() -> Earlier {
        let record = json!({"verdict": "confirmed", "fingerprint": "old-fp", "title": "Injection in save"});
        let entry = json!({
            "fingerprint": "old-fp", "status": "confirmed", "row": "proven", "facts": facts(), "identity": identity(),
            "skill": "v1", "record": record
        });
        Earlier { scans: vec![json!({"scanId": "scan-a", "commit": "c1", "model": "m1", "effort": "high", "entries": [entry]})] }
    }

    fn same() -> Same<'static> {
        Same { commit: "c1", skill: "v1", model: "m1", effort: "high" }
    }

    #[test]
    fn a_candidate_with_the_same_commit_skill_model_effort_identity_and_code_keeps_its_status() {
        let repo = repo("same", CODE);
        let reused = earlier().find(&repo, &same(), "new-fp", &identity()).expect("the status carries over");
        assert_eq!(reused.record["fingerprint"], "new-fp");
        assert_eq!(reused.record["verdict"], "confirmed");
        assert_eq!(reused.record["status_reused_from"], "scan-a");
    }

    #[test]
    fn a_status_reused_twice_still_names_the_scan_that_checked_it() {
        let repo = repo("chain", CODE);
        let mut chained = earlier();
        chained.scans[0]["entries"][0]["record"]["status_reused_from"] = json!("scan-0");
        let reused = chained.find(&repo, &same(), "new-fp", &identity()).unwrap();
        assert_eq!(reused.record["status_reused_from"], "scan-0");
    }

    #[test]
    fn a_change_to_any_one_input_causes_a_new_check() {
        let cases: [(&str, Same<'static>, Value, &str); 6] = [
            ("commit", Same { commit: "c2", ..same() }, identity(), CODE),
            ("skill version", Same { skill: "v2", ..same() }, identity(), CODE),
            ("model", Same { model: "m2", ..same() }, identity(), CODE),
            ("effort", Same { effort: "low", ..same() }, identity(), CODE),
            ("identity", same(), json!({"class": "injection", "file": "src/a.ts", "function": "load"}), CODE),
            ("quoted code", same(), identity(), "const name = req.body.other;\ndb.query(\"select \" + other);\n"),
        ];
        for (what, same, identity, code) in cases {
            let repo = repo("changed", code);
            assert!(earlier().find(&repo, &same, "new-fp", &identity).is_none(), "a changed {what} must not reuse a status");
        }
    }

    #[test]
    fn nothing_is_reused_when_the_handed_over_file_is_missing_or_unreadable() {
        let work = std::env::temp_dir().join(format!("elise-reuse-file-{}", std::process::id()));
        let _ = fs::remove_dir_all(&work);
        fs::create_dir_all(work.join("out")).unwrap();
        assert!(Earlier::read(&work).scans.is_empty());
        fs::write(work.join("out").join(CHECKED_STATUSES_FILE), "not json").unwrap();
        assert!(Earlier::read(&work).scans.is_empty());
    }

    #[test]
    fn the_skill_version_changes_with_any_part_of_the_text() {
        assert_eq!(version_of(&["a", "b"]), version_of(&["a", "b"]));
        assert_ne!(version_of(&["a", "b"]), version_of(&["a", "c"]));
        assert_ne!(version_of(&["ab", "c"]), version_of(&["a", "bc"]));
    }
}
