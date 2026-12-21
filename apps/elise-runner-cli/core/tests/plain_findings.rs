use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};

static NEXT_FILE: AtomicUsize = AtomicUsize::new(0);

fn skill() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../elise-engine-api/skills/security-audit")
}

fn steps() -> Value {
    json!([
        {"kind": "entrypoint", "label": "Visitor sends a file", "file": "src/upload.ts", "line": 3, "scope": "upload", "description": "the route"},
        {"kind": "propagation", "label": "File name is kept as sent", "file": "src/upload.ts", "line": 7, "scope": "upload", "description": "the name"},
        {"kind": "sink", "label": "File is saved to disk", "file": "src/upload.ts", "line": 9, "scope": "upload", "description": "the write"}
    ])
}

fn confirmed() -> Value {
    json!({
        "verdict": "confirmed", "fingerprint": "fp-1", "title": "Upload accepts any type", "description": "Any file is stored.",
        "root_cause": "No type check.", "intended_behavior": "Only images are stored.",
        "plain": {
            "summary": "Anyone can upload any kind of file. The site then keeps it.",
            "who": "Any visitor to the site",
            "what_happens": "A visitor could fill the storage with files that are not pictures.",
            "fix": "Only accept picture files when someone uploads."
        },
        "fix_at": 1,
        "trace": steps(),
        "evidence": [{"file": "src/upload.ts", "line": 1, "description": "no check"}], "conditions": [],
        "execution": {"attacker_perspective": "a signed-in user", "payloads": ["a text file"], "instructions": ["Upload the file."], "observed_result": "The source writes the file with no type check. Read, not run."},
        "remediation": {"strategy": "Check the type before the write."},
        "severity": {"likelihood": {"score": "high", "reason": "any user"}, "impact": {"score": "high", "reason": "stored content"}, "overall_severity": "high"},
        "confidence": {"score": "medium", "reason": "source only"}
    })
}

fn needs_validation() -> Value {
    json!({
        "verdict": "needs_validation", "fingerprint": "fp-1", "title": "Upload may accept any type", "description": "A file may be stored.",
        "claimed_root_cause": "No type check.",
        "plain": {
            "summary": "Uploads might not be limited to pictures. This depends on a setting the code cannot show.",
            "who": "Any visitor to the site",
            "what_happens": "A visitor might store files that are not pictures.",
            "check": "Ask whoever runs the server whether it limits what files can be saved."
        },
        "trace": steps(),
        "evidence": [{"file": "src/upload.ts", "line": 1, "description": "no check"}],
        "blocker": "deployment_config",
        "blockers": ["The server setting is not in the code."],
        "validation_plan": {"deployment": "Ask the owner to read the storage setting."}
    })
}

fn checked(record: &Value) -> (bool, String) {
    let dir = std::env::temp_dir().join(format!("elise-plain-findings-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join(format!("record-{}.json", NEXT_FILE.fetch_add(1, Ordering::Relaxed)));
    std::fs::write(&file, Value::Array(vec![record.clone()]).to_string()).unwrap();
    let out = Command::new("node").arg(skill().join("validate-findings.cjs")).arg(&file).output().expect("node must be installed");
    let _ = std::fs::remove_file(&file);
    (out.status.success(), String::from_utf8_lossy(&out.stderr).into_owned())
}

#[test]
fn a_valid_confirmed_record_and_a_valid_needs_validation_record_pass() {
    for record in [confirmed(), needs_validation()] {
        let (passed, why) = checked(&record);
        assert!(passed, "{record}: {why}");
    }
}

#[test]
fn a_needs_validation_record_needs_one_of_the_three_blockers() {
    for blocker in ["server_code_absent", "db_procedure_absent", "deployment_config"] {
        let (passed, why) = checked(&with(needs_validation(), |r| r["blocker"] = json!(blocker)));
        assert!(passed, "{blocker}: {why}");
    }
    let refused = [
        ("no blocker", with(needs_validation(), |r| drop(r.as_object_mut().unwrap().remove("blocker")))),
        ("no sandbox", with(needs_validation(), |r| r["blocker"] = json!("no sandbox"))),
        ("could not run the code", with(needs_validation(), |r| r["blocker"] = json!("could not run the code"))),
        ("a blocker with no list entry", with(needs_validation(), |r| r["blockers"] = json!([]))),
    ];
    for (name, record) in refused {
        let (passed, why) = checked(&record);
        assert!(!passed && why.contains("blocker"), "{name}: expected a refusal naming blocker, got passed={passed}: {why}");
    }
}

#[test]
fn abbreviations_do_not_end_a_sentence() {
    let mut record = confirmed();
    record["plain"]["summary"] = json!("Anyone, e.g. a visitor, can upload files, i.e. any type, etc. The site keeps them vs. refusing.");
    let (passed, why) = checked(&record);
    assert!(passed, "{why}");
}

#[test]
fn the_check_refuses_a_record_that_breaks_the_plain_text_rules_and_names_the_field() {
    let long = "word ".repeat(80);
    let cases: Vec<(&str, Value, &str)> = vec![
        ("no plain object", with(confirmed(), |r| drop(r.as_object_mut().unwrap().remove("plain"))), "plain"),
        (
            "confirmed without what_happens",
            with(confirmed(), |r| drop(r["plain"].as_object_mut().unwrap().remove("what_happens"))),
            "what_happens",
        ),
        ("confirmed without fix", with(confirmed(), |r| drop(r["plain"].as_object_mut().unwrap().remove("fix"))), "fix"),
        (
            "needs_validation without check",
            with(needs_validation(), |r| drop(r["plain"].as_object_mut().unwrap().remove("check"))),
            "check",
        ),
        ("a step without a label", with(confirmed(), |r| drop(r["trace"][0].as_object_mut().unwrap().remove("label"))), "label"),
        (
            "summary of three sentences",
            with(confirmed(), |r| r["plain"]["summary"] = json!("One thing. Two things. Three things.")),
            "plain.summary",
        ),
        ("who over its limit", with(confirmed(), |r| r["plain"]["who"] = json!(long.clone())), "plain.who"),
        ("a label of seven words", with(confirmed(), |r| r["trace"][1]["label"] = json!("one two three four five six seven")), "label"),
        ("fix_at past the last step", with(confirmed(), |r| r["fix_at"] = json!(3)), "fix_at"),
        (
            "jargon in a plain field",
            with(confirmed(), |r| r["plain"]["what_happens"] = json!("A Principal could save files.")),
            "plain.what_happens",
        ),
    ];
    let inflected = [
        "Someone exploited it.",
        "Many exploits exist.",
        "Known vulnerabilities remain.",
        "Extra privileges are given.",
        "Several injections happen.",
        "The payloads are stored.",
        "The sinks are open.",
        "The invariants are broken.",
        "Two principals share it.",
        "The input is sanitized.",
    ];
    let mut cases = cases;
    for text in inflected {
        cases.push(("an inflected jargon word", with(confirmed(), |r| r["plain"]["what_happens"] = json!(text)), "plain.what_happens"));
    }
    cases.push((
        "summary of three sentences with abbreviations",
        with(confirmed(), |r| r["plain"]["summary"] = json!("One thing, e.g. this. Two things. Three things.")),
        "plain.summary",
    ));
    for (name, record, field) in cases {
        let (passed, why) = checked(&record);
        assert!(!passed && why.contains(field), "{name}: expected a refusal naming {field}, got passed={passed}: {why}");
    }
}

fn with(mut record: Value, change: impl FnOnce(&mut Value)) -> Value {
    change(&mut record);
    record
}
