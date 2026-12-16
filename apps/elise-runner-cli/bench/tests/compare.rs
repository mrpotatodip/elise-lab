use elise_runner_bench::compare::{compare, Comparison, Share};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;

struct Folder(PathBuf);

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn folder(name: &str) -> Folder {
    let root = std::env::temp_dir().join(format!("elise-bench-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();
    Folder(root)
}

fn details() -> Value {
    json!({
        "scan": {
            "status": "succeeded", "commit": "abc1234", "model": "made-up-model", "effort": "high",
            "createdAt": "2026-02-28T23:59:00.000Z", "finishedAt": "2026-03-01T00:09:30.000Z"
        },
        "cost": { "costUsd": 2.5 }
    })
}

fn finding(fingerprint: &str, verdict: &str) -> Value {
    json!({ "fingerprint": fingerprint, "verdict": verdict, "title": format!("made up {fingerprint}") })
}

impl Folder {
    fn scan(&self, name: &str, details: Value, findings: Option<Value>) -> PathBuf {
        let dir = self.0.join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("scan.json"), details.to_string()).unwrap();
        fs::write(dir.join("skill-version"), "v1\n").unwrap();
        if let Some(findings) = findings {
            fs::write(dir.join("findings.json"), findings.to_string()).unwrap();
        }
        dir
    }

    fn compare(&self, scans: &[PathBuf], problems: Value) -> Result<Comparison, String> {
        let file = self.0.join("problems.json");
        fs::write(&file, json!({ "problems": problems }).to_string()).unwrap();
        compare(scans, &file)
    }
}

fn share(got: usize, of: usize) -> Option<Share> {
    Some(Share { got, of })
}

#[test]
fn three_identical_scans_meet_every_mark_with_their_cost_and_time() {
    let root = folder("identical");
    let findings = json!([finding("f1", "confirmed"), finding("f2", "needs_validation"), finding("f3", "rejected")]);
    let mut with_blocker = findings.clone();
    with_blocker[1]["blocker"] = json!("deployment_config");
    let scans = ["a", "b", "c"].map(|name| root.scan(name, details(), Some(with_blocker.clone())));

    let got = root
        .compare(
            &scans,
            json!([
                { "id": "K1", "known": true, "findings": ["a:f1", "b:f1", "c:f1"] },
                { "id": "P2", "findings": ["a:f2", "b:f2", "c:f2"] }
            ]),
        )
        .unwrap();

    assert_eq!((got.same_status, got.shared, got.known_found), (share(6, 6), share(2, 2), share(3, 3)));
    assert_eq!((got.duplicates, got.unblocked, got.warnings.len(), got.unlisted.len()), (0, 0, 0, 0));
    assert_eq!((got.scans[0].findings, got.scans[0].cost_usd, got.scans[0].seconds), (2, Some(2.5), Some(630)));
    let report = got.report();
    assert!(report.contains("matched by hand") && report.contains("Result: PASS"), "{report}");
}

#[test]
fn partly_shared_scans_count_what_all_share_what_was_missed_and_what_changed_status() {
    let root = folder("partly");
    let a = root.scan("a", details(), Some(json!([finding("x", "confirmed"), finding("y", "confirmed")])));
    let b = root.scan("b", details(), Some(json!([finding("x2", "needs_validation")])));
    let c = root.scan("c", details(), Some(json!([finding("x", "confirmed"), finding("z", "confirmed")])));

    let got = root
        .compare(
            &[a, b, c],
            json!([
                { "id": "K1", "known": true, "findings": ["a:x", "b:x2", "c:x"] },
                { "id": "K2", "known": true, "findings": ["a:y"] },
                { "id": "K3", "known": true, "findings": [] }
            ]),
        )
        .unwrap();

    assert_eq!((got.same_status, got.shared, got.known_found), (share(2, 3), share(1, 3), share(4, 9)));
    assert_eq!(got.unblocked, 1);
    assert_eq!(got.unlisted, ["c:z (made up z)"]);
    assert!(got.report().contains("Result: FAIL"));
}

#[test]
fn a_candidate_one_scan_confirms_and_another_rejects_changed_status() {
    let root = folder("rejected");
    let a = root.scan("a", details(), Some(json!([finding("f1", "confirmed")])));
    let b = root.scan("b", details(), Some(json!([finding("f1", "rejected")])));

    let got = root.compare(&[a, b], json!([{ "id": "P1", "findings": ["a:f1", "b:f1"] }])).unwrap();

    assert_eq!((got.same_status, got.shared), (share(1, 2), share(0, 1)));
}

#[test]
fn a_problem_listed_twice_in_one_scan_is_a_duplicate() {
    let root = folder("duplicated");
    let a = root.scan("a", details(), Some(json!([finding("f1", "confirmed"), finding("f1b", "confirmed")])));
    let b = root.scan("b", details(), Some(json!([finding("g", "confirmed"), finding("g", "confirmed")])));

    let got = root.compare(&[a, b], json!([{ "id": "P1", "findings": ["a:f1", "a:f1b", "b:g"] }])).unwrap();

    assert_eq!((got.duplicates, got.shared), (2, share(1, 1)));
}

#[test]
fn a_failed_scan_counts_as_a_failure_and_finds_nothing() {
    let root = folder("failed");
    let mut failed = details();
    failed["scan"]["status"] = json!("failed");
    let findings = json!([finding("f1", "confirmed")]);
    let a = root.scan("a", details(), Some(findings.clone()));
    let b = root.scan("b", details(), Some(findings.clone()));
    let c = root.scan("c", failed, None);

    let got = root.compare(&[a, b, c], json!([{ "id": "K1", "known": true, "findings": ["a:f1", "b:f1"] }])).unwrap();

    assert!(got.scans[2].failed);
    assert_eq!((got.shared, got.known_found), (share(0, 1), share(2, 3)));
    let report = got.report();
    assert!(report.contains("failed: c") && report.contains("Result: FAIL"), "{report}");
}

#[test]
fn scans_that_differ_in_commit_model_effort_or_skill_version_are_warned_about() {
    let root = folder("differ");
    let mut other = details();
    other["scan"]["commit"] = json!("def5678");
    other["scan"]["model"] = json!("another-model");
    other["scan"]["effort"] = json!("low");
    let a = root.scan("a", details(), Some(json!([])));
    let b = root.scan("b", other, Some(json!([])));
    fs::write(b.join("skill-version"), "v2").unwrap();

    let warnings = root.compare(&[a, b], json!([])).unwrap().warnings.join("\n");

    for what in ["commit", "model", "effort", "Skill version"] {
        assert!(warnings.contains(&format!("differ in {what}")), "{warnings}");
    }
}

#[test]
fn a_match_that_names_no_finding_is_refused() {
    let root = folder("typo");
    let a = root.scan("a", details(), Some(json!([finding("f1", "confirmed")])));

    let refused = root.compare(&[a], json!([{ "id": "K1", "known": true, "findings": ["a:f9"] }])).unwrap_err();

    assert!(refused.contains("a:f9"), "{refused}");
}
