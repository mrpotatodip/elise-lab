use elise_runner_core::ledger::{apply_check_updates, example_update, read_ledger, split_updates};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;

const LIST: &str = r#"{"entries":[{"surface":"src/upload.ts#POST /upload","boundary":"src/upload.ts#checkType","subsystem":"packages/api","paths":["src/upload.ts"],"classes":["Resource and file handling"]}]}"#;

#[derive(Debug, PartialEq)]
enum Expect {
    Valid,
    ValidOnceFingerprintsAreCleared,
    Invalid,
}

fn skill() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../elise-engine-api/skills/security-audit")
}

fn node(script: &str, args: &[&Path]) -> bool {
    Command::new("node").arg(skill().join(script)).args(args).output().expect("node must be installed").status.success()
}

fn built_ledger(dir: &Path) -> Value {
    built_ledger_of(dir, LIST)
}

fn built_ledger_of(dir: &Path, text: &str) -> Value {
    let list = dir.join("list.json");
    let ledger = dir.join("built.json");
    std::fs::write(&list, text).unwrap();
    assert!(Command::new("node")
        .arg(skill().join("build-coverage-ledger.cjs"))
        .args(["build"])
        .arg(&list)
        .arg(&ledger)
        .arg("standard")
        .output()
        .unwrap()
        .status
        .success());
    serde_json::from_str(&std::fs::read_to_string(ledger).unwrap()).unwrap()
}

fn check() -> Value {
    json!({"agent_id":"hunter-1","reviewed_paths":["src/upload.ts"],"invariant":"only images are stored","method":"source","result":"the type is checked","artifact":null})
}

fn unit_with(base: &Value, changes: Value) -> Value {
    let mut ledger = base.clone();
    let unit = ledger[0].as_object_mut().unwrap();
    for (key, value) in changes.as_object().unwrap() {
        unit.insert(key.clone(), value.clone());
    }
    ledger
}

fn finished(status: &str) -> Value {
    json!({"status":status,"agent_id":"hunter-1","reviewed_paths":["src/upload.ts"],"local_checks":[check()]})
}

fn merged(mut base: Value, extra: Value) -> Value {
    let map = base.as_object_mut().unwrap();
    for (key, value) in extra.as_object().unwrap() {
        map.insert(key.clone(), value.clone());
    }
    base
}

#[test]
fn the_typed_reader_and_the_skills_validator_agree_on_every_ledger_in_the_set() {
    let dir = std::env::temp_dir().join(format!("eliselab-ledger-parity-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let base = built_ledger(&dir);
    let covered = finished("covered");
    let verifier = merged(check(), json!({"agent_id":"verifier-1"}));
    let candidate = merged(finished("candidate"), json!({"result_fingerprints":["fp-1"],"local_checks":[check(), verifier]}));
    let cases: Vec<(&str, Value, Expect)> = vec![
        ("a planned unit as built", base.clone(), Expect::Valid),
        ("a covered unit", unit_with(&base, covered.clone()), Expect::Valid),
        ("a candidate with a fingerprint", unit_with(&base, candidate.clone()), Expect::Valid),
        (
            "thirteen covered units that kept their fingerprints (the Scan that failed on the ledger), cut down to one",
            unit_with(&base, merged(covered.clone(), json!({"result_fingerprints":["fp-1"]}))),
            Expect::ValidOnceFingerprintsAreCleared,
        ),
        (
            "checks written as plain sentences (the Scan that failed in the hunt), cut down to one",
            unit_with(&base, merged(covered.clone(), json!({"local_checks":["checked that only images are stored"]}))),
            Expect::Invalid,
        ),
        ("a candidate with no fingerprint", unit_with(&base, finished("candidate")), Expect::Invalid),
        ("a covered unit with no owner", unit_with(&base, merged(covered.clone(), json!({"agent_id":null}))), Expect::Invalid),
        ("a planned unit with an owner", unit_with(&base, json!({"agent_id":"hunter-1"})), Expect::Invalid),
        ("an in_progress unit with checks", unit_with(&base, finished("in_progress")), Expect::Invalid),
        ("a deferred unit with no reason", unit_with(&base, json!({"status":"deferred"})), Expect::Invalid),
        ("a blocked unit with no blocker", unit_with(&base, finished("blocked")), Expect::Invalid),
        (
            "a covered unit with something unresolved",
            unit_with(&base, merged(covered.clone(), json!({"unresolved":["x"]}))),
            Expect::Invalid,
        ),
        (
            "a local check with no artifact",
            unit_with(&base, merged(covered.clone(), json!({"local_checks":[merged(check(), json!({"method":"local"}))]}))),
            Expect::Invalid,
        ),
        (
            "a check with an unsafe agent id",
            unit_with(&base, merged(covered.clone(), json!({"local_checks":[merged(check(), json!({"agent_id":"Hunter 1"}))]}))),
            Expect::Invalid,
        ),
    ];

    for (name, ledger, expect) in cases {
        let text = ledger.to_string();
        let original = dir.join("original.json");
        std::fs::write(&original, &text).unwrap();
        let validator_accepts_original = node("validate-coverage-ledger.cjs", &[&original]);
        match (read_ledger(&text), &expect) {
            (Ok(units), Expect::Valid) => {
                assert!(units.iter().all(|unit| !unit.cleared_fingerprints), "{name}");
                assert!(validator_accepts_original, "{name}: the reader accepts it and the validator does not");
            }
            (Ok(units), Expect::ValidOnceFingerprintsAreCleared) => {
                assert!(units.iter().any(|unit| unit.cleared_fingerprints), "{name}");
                assert!(!validator_accepts_original, "{name}: the validator should refuse the fingerprints");
                let cleared = dir.join("cleared.json");
                std::fs::write(&cleared, Value::Array(units.iter().map(|unit| unit.to_value()).collect()).to_string()).unwrap();
                assert!(node("validate-coverage-ledger.cjs", &[&cleared]), "{name}: the cleared ledger must pass the validator");
            }
            (Err(_), Expect::Invalid) => assert!(!validator_accepts_original, "{name}: the reader refuses it and the validator does not"),
            (read, expect) => panic!("{name}: expected {expect:?}, the reader said {:?}", read.map(|units| units.len())),
        }
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn an_entry_without_classes_gets_five_default_classes_in_quick_and_standard_and_six_in_deep() {
    let dir = std::env::temp_dir().join(format!("eliselab-default-classes-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let list = dir.join("list.json");
    std::fs::write(
        &list,
        r#"{"entries":[{"surface":"src/a.ts#GET /a","boundary":"src/a.ts#guard","subsystem":"packages/api","paths":["src/a.ts"]}]}"#,
    )
    .unwrap();
    let classes_in = |profile: &str| -> Vec<String> {
        let ledger = dir.join(format!("{profile}.json"));
        let built = Command::new("node")
            .arg(skill().join("build-coverage-ledger.cjs"))
            .arg("build")
            .arg(&list)
            .arg(&ledger)
            .arg(profile)
            .output()
            .unwrap();
        assert!(built.status.success(), "{}", String::from_utf8_lossy(&built.stderr));
        let units: Value = serde_json::from_str(&std::fs::read_to_string(ledger).unwrap()).unwrap();
        units.as_array().unwrap().iter().map(|unit| unit["attack_class"].as_str().unwrap().to_string()).collect()
    };

    let (quick, standard, deep) = (classes_in("quick"), classes_in("standard"), classes_in("deep"));
    let _ = std::fs::remove_dir_all(dir);

    assert_eq!(quick.len(), 5, "{quick:?}");
    assert_eq!(standard.len(), 5, "{standard:?}");
    assert_eq!(deep.len(), 6, "{deep:?}");
    assert!(!quick.iter().any(|class| class.contains("Absent and uneven controls")), "{quick:?}");
    assert!(!standard.iter().any(|class| class.contains("Absent and uneven controls")), "{standard:?}");
    assert!(deep.iter().any(|class| class.contains("Absent and uneven controls")), "{deep:?}");
}

#[test]
fn a_plain_text_check_in_a_hunters_update_is_refused_with_the_unit_named() {
    let update = json!([{"coverage_id":"unit-a","status":"covered","agent_id":"hunter-1","local_checks":["looked at it"]},
        {"coverage_id":"unit-b","status":"covered","agent_id":"hunter-1","reviewed_paths":["src/a.ts"],"local_checks":[check()]}]);

    let (good, refused) = split_updates(&update.to_string()).unwrap();

    assert_eq!(good.len(), 1);
    assert_eq!(refused.len(), 1);
    assert_eq!(refused[0].0.as_deref(), Some("unit-a"));
    assert!(refused[0].1.contains("local_checks[0]"), "{}", refused[0].1);
}

#[test]
fn an_unknown_field_in_an_update_is_refused() {
    let update = json!([{"coverage_id":"unit-a","notes":"x"}]);

    let (good, refused) = split_updates(&update.to_string()).unwrap();

    assert!(good.is_empty());
    assert!(refused[0].1.contains("notes"));
}

#[test]
fn the_reader_agrees_with_every_shared_profile_check_fixture() {
    let folder = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../packages/contracts/fixtures/profile-check");
    let mut seen = 0;
    for entry in std::fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|extension| extension != "json") {
            continue;
        }
        let fixture: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let name = fixture["name"].as_str().unwrap();
        let read = read_ledger(&fixture["files"]["ledger"].to_string());
        match (fixture["runner"].as_str().unwrap(), read) {
            ("accepted", Ok(_)) => {}
            ("refused", Err(why)) => {
                let unit = fixture["refusedUnit"].as_str().unwrap();
                assert!(why.contains(&format!("unit {unit}:")), "{name}: the refusal should name unit {unit}: {why}");
            }
            (expected, read) => panic!("{name}: the fixture says {expected}, the reader said {:?}", read.map(|units| units.len())),
        }
        seen += 1;
    }
    assert!(seen >= 5, "only {seen} fixtures were read");
}

#[test]
fn the_example_unit_in_the_hunter_prompt_is_one_the_reader_accepts() {
    let example: Value = serde_json::from_str(&example_update()).unwrap();

    let (good, refused) = split_updates(&example.to_string()).unwrap();

    assert_eq!((good.len(), refused.len()), (1, 0));
}

fn hunted_candidate() -> Vec<Value> {
    let hunter = merged(check(), json!({"agent_id":"hunter-1"}));
    vec![
        json!({"coverage_id":"unit-a","wave":1,"status":"candidate","agent_id":"hunter-1","reviewed_paths":["src/upload.ts"],"local_checks":[hunter],"result_fingerprints":["fp-1"],"unresolved":[]}),
    ]
}

fn verifier_check() -> Value {
    merged(check(), json!({"agent_id":"verifier-1","reviewed_paths":["src/other.ts"]}))
}

#[test]
fn a_verifiers_check_is_added_and_the_hunter_stays_the_owner() {
    let mut ledger = hunted_candidate();
    let update = json!({"coverage_id":"unit-a","status":"covered","local_checks":[verifier_check()],"result_fingerprints":[]});

    let done = apply_check_updates(&mut ledger, vec![update]);

    assert_eq!((done.applied, done.refused.len()), (1, 0));
    assert_eq!(ledger[0]["agent_id"], "hunter-1");
    assert_eq!(ledger[0]["local_checks"].as_array().unwrap().len(), 2);
    assert_eq!(ledger[0]["reviewed_paths"], json!(["src/upload.ts", "src/other.ts"]));
    assert_eq!(ledger[0]["status"], "covered");
}

#[test]
fn a_hunter_check_listed_again_is_not_added_twice() {
    let mut ledger = hunted_candidate();
    let again = ledger[0]["local_checks"][0].clone();
    let update = json!({"coverage_id":"unit-a","local_checks":[again, verifier_check()]});

    apply_check_updates(&mut ledger, vec![update]);

    assert_eq!(ledger[0]["local_checks"].as_array().unwrap().len(), 2);
}

#[test]
fn a_check_update_that_changes_the_owner_or_the_wave_is_refused_with_the_unit_named() {
    for (field, value) in [("agent_id", json!("verifier-1")), ("wave", json!(2))] {
        let mut ledger = hunted_candidate();
        let before = ledger.clone();
        let mut update = json!({"coverage_id":"unit-a","status":"covered","local_checks":[verifier_check()]});
        update[field] = value;

        let done = apply_check_updates(&mut ledger, vec![update]);

        assert_eq!(done.applied, 0, "{field}");
        assert_eq!(done.refused[0].0.as_deref(), Some("unit-a"), "{field}");
        assert!(done.refused[0].1.contains(field), "{field}: {}", done.refused[0].1);
        assert_eq!(ledger, before, "{field}: a refused update changes nothing");
    }
}

#[test]
fn a_check_update_that_repeats_the_owner_and_wave_unchanged_is_applied() {
    let mut ledger = hunted_candidate();
    let update = json!({"coverage_id":"unit-a","agent_id":"hunter-1","wave":1,"local_checks":[verifier_check()]});

    let done = apply_check_updates(&mut ledger, vec![update]);

    assert_eq!((done.applied, done.refused.len()), (1, 0));
}

#[test]
fn an_update_for_a_unit_not_in_the_ledger_is_left_for_the_merge_script() {
    let mut ledger = hunted_candidate();

    let done = apply_check_updates(&mut ledger, vec![json!({"coverage_id":"unit-new"})]);

    assert_eq!((done.applied, done.left.len()), (0, 1));
}

#[test]
fn an_update_naming_a_block_the_skill_does_not_have_is_rejected_and_the_rest_of_the_ledger_is_kept() {
    let dir = std::env::temp_dir().join(format!("eliselab-ledger-blocks-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let ledger_file = dir.join("ledger.json");
    let updates_file = dir.join("updates.json");
    let two_classes =
        LIST.replace(r#""classes":["Resource and file handling"]"#, r#""classes":["Resource and file handling","Injection"]"#);
    std::fs::write(&ledger_file, built_ledger_of(&dir, &two_classes).to_string()).unwrap();
    let ledger: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(&ledger_file).unwrap()).unwrap();
    let (bad, good) = (ledger[0]["coverage_id"].as_str().unwrap(), ledger[1]["coverage_id"].as_str().unwrap());
    let updates = json!([
        {"coverage_id": bad, "selected_companion_blocks": ["ATTACK-CLASSES.md#More to check: Nothing of the kind"], "status": "covered", "agent_id": "hunter-1", "reviewed_paths": ["src/upload.ts"], "local_checks": [check()]},
        {"coverage_id": good, "selected_companion_blocks": ["ATTACK-CLASSES.md#More to check: API styles"], "status": "covered", "agent_id": "hunter-1", "reviewed_paths": ["src/upload.ts"], "local_checks": [check()]}
    ]);
    std::fs::write(&updates_file, updates.to_string()).unwrap();

    let merged = Command::new("node")
        .arg(skill().join("build-coverage-ledger.cjs"))
        .arg("merge")
        .arg(&ledger_file)
        .arg(&updates_file)
        .output()
        .unwrap();

    assert!(merged.status.success(), "{}", String::from_utf8_lossy(&merged.stderr));
    let after: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(&ledger_file).unwrap()).unwrap();
    let unit = |id: &str| after.iter().find(|unit| unit["coverage_id"] == id).unwrap().clone();
    assert_eq!(unit(bad)["status"], "planned");
    assert_eq!(unit(good)["status"], "covered");
    let rejected: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(dir.join("ledger-updates.rejected.json")).unwrap()).unwrap();
    assert_eq!(rejected.len(), 1);
    assert_eq!(rejected[0]["coverage_id"], bad);
    assert!(rejected[0]["message"].as_str().unwrap().contains("More to check: Nothing of the kind"), "{}", rejected[0]);
}
