use crate::support;

use serde_json::{json, Value};
use support::{branch_json, finding_json, repo_json, scan_json, verdict_json, Engine, Output, Runner};

const WIDGETS: &str = "a1111111-1111-4111-8111-111111111111";
const GADGETS: &str = "a2222222-2222-4222-8222-222222222222";
const COMMIT: &str = "0123456789abcdef0123456789abcdef01234567";
const SCAN: &str = "000000001-aaaa";
const OLD: &str = "000000002-bbbb";
const FAILED: &str = "000000003-cccc";
const REPORT: &str = "# Report\n\nOne injection and a weak token.\n";

fn seeded() -> (Engine, Runner) {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_repo(repo_json(GADGETS, "github", None, "acme/gadgets"));
    engine.set_branches(WIDGETS, vec![branch_json("main", true, Some(SCAN), Some(COMMIT)), branch_json("dev", false, None, None)]);
    engine.set_branches(GADGETS, vec![branch_json("main", true, None, None)]);
    engine.set_verdict(WIDGETS, COMMIT, verdict_json(COMMIT, "fail"));

    let mut scan = scan_json(SCAN, WIDGETS, "acme/widgets", "succeeded");
    scan["commitSha"] = json!(COMMIT);
    scan["finishedAt"] = json!("2026-11-20T10:06:00.000Z");
    scan["files"] = json!(["REPORT.md", "findings.json", "scan.bin"]);
    scan["artifacts"] = json!([
        { "name": "REPORT.md", "sizeBytes": REPORT.len(), "contentType": "text/markdown" },
        { "name": "findings.json", "sizeBytes": 2, "contentType": "application/json" },
        { "name": "scan.bin", "sizeBytes": 4, "contentType": "application/octet-stream" },
    ]);
    scan["usage"] = json!({
        "inputTokens": 1, "outputTokens": 1, "cacheReadTokens": 0, "cacheWriteTokens": 0, "costUsd": 1.234, "turns": 3, "durationMs": 60000,
    });
    scan["summary"] = json!({
        "total": 3,
        "severity": { "critical": 0, "high": 1, "medium": 0, "low": 1, "informational": 0 },
        "needsValidation": 1,
        "new": 2,
        "carried": 1,
        "recheck": null,
    });
    scan["runner"] = json!({ "id": "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b", "name": "build-box" });
    engine.add_scan(scan);
    engine.add_finding(finding_json(SCAN, "acme/widgets", Some("high"), "confirmed", "SQL built from input"));
    engine.add_finding(finding_json(SCAN, "acme/widgets", Some("low"), "confirmed", "Weak token"));
    engine.add_finding(finding_json(SCAN, "acme/widgets", None, "needs_validation", "Maybe an open redirect"));
    engine.set_file(SCAN, "REPORT.md", REPORT.as_bytes());
    engine.set_file(SCAN, "findings.json", b"[]");
    engine.set_file(SCAN, "scan.bin", &[0, 159, 146, 150]);

    let mut old = scan_json(OLD, WIDGETS, "acme/widgets", "succeeded");
    old["files"] = json!(["findings.json"]);
    engine.add_scan(old);
    engine.set_file(
        OLD,
        "findings.json",
        br#"[
          {"status":"confirmed","severity":"critical","title":"Hard-coded key","location":[{"file":"cfg.ts","line":4}]},
          {"verdict":"needs_validation","title":"Odd cookie","severity":{"overall_severity":"low"},"evidence":[{"file":"web.ts","line":9}]},
          {"verdict":"rejected","title":"Dead code"}
        ]"#,
    );

    let mut failed = scan_json(FAILED, GADGETS, "acme/gadgets", "failed");
    failed["error"] = json!("The agent ran out of budget");
    engine.add_scan(failed);

    engine.set_diff(
        SCAN,
        json!({
            "scanId": SCAN,
            "previousScanId": "000000000-zzzz",
            "new": [{ "fingerprint": "f1", "status": "confirmed", "severity": "high", "title": "SQL built from input", "class": "injection", "file": "src/db.ts", "line": 12 }],
            "stillOpen": [],
            "regressed": [],
            "fixed": [{ "fingerprint": "f2", "status": "confirmed", "severity": "low", "title": "Old header", "class": "headers", "file": null, "line": null }],
            "notRechecked": [],
        }),
    );
    engine.set_diff(
        OLD,
        json!({ "scanId": OLD, "previousScanId": null, "new": [], "stillOpen": [], "regressed": [], "fixed": [], "notRechecked": [] }),
    );

    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access("read")));
    (engine, runner)
}

fn json_of(output: &Output) -> Value {
    serde_json::from_str(&output.stdout).unwrap_or_else(|why| panic!("{why}: {}{}", output.stdout, output.stderr))
}

fn titles(shown: &Value, key: &str) -> Vec<String> {
    shown[key].as_array().unwrap().iter().map(|finding| finding["title"].as_str().unwrap().to_string()).collect()
}

#[test]
fn report_json_holds_the_summary_the_verdict_and_the_top_findings() {
    let (_engine, runner) = seeded();

    let output = runner.run(&["report", "000000001", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let shown = json_of(&output);
    assert_eq!((shown["schemaVersion"].clone(), shown["ok"].clone(), shown["exitCode"].clone()), (json!(1), json!(true), json!(0)));
    assert_eq!(
        shown["scan"],
        json!({
            "id": SCAN,
            "repo": "acme/widgets",
            "repoId": WIDGETS,
            "branch": "main",
            "status": "succeeded",
            "profile": "standard",
            "profileMet": null,
            "commit": COMMIT,
            "createdAt": "2026-11-20T10:00:00.000Z",
            "finishedAt": "2026-11-20T10:06:00.000Z",
            "costUsd": 1.234,
            "runner": "build-box",
            "error": null,
            "partial": false,
            "partialReason": null,
        })
    );
    assert_eq!(
        shown["summary"],
        json!({
            "total": 3,
            "severity": { "critical": 0, "high": 1, "medium": 0, "low": 1, "informational": 0 },
            "needsValidation": 1,
            "new": 2,
            "carried": 1,
        })
    );
    assert_eq!(shown["verdict"], verdict_json(COMMIT, "fail"));
    assert_eq!(titles(&shown, "topFindings"), ["SQL built from input", "Weak token", "Maybe an open redirect"]);
    let first = &shown["topFindings"][0];
    assert_eq!(
        (first["severity"].clone(), first["status"].clone(), first["file"].clone(), first["line"].clone(), first["fix"].clone()),
        (json!("high"), json!("confirmed"), json!("src/db.ts"), json!(12), json!("Use a parameter"))
    );
    assert!(shown.get("reportMarkdown").is_none());
}

#[test]
fn report_prints_the_figures_the_scan_page_shows() {
    let (_engine, runner) = seeded();

    let output = runner.run(&["report", "000000001"], "");

    assert_eq!(output.code, 0, "{}", output.stderr);
    for wanted in [
        "acme/widgets  main  Scan 000000001-aaaa",
        "Status: succeeded  Profile: standard  Commit: 0123456",
        "Cost: $1.23, estimated at list price. It ran on build-box, so nothing was billed.",
        "Findings: 3 findings (critical 0, high 1, medium 0, low 1, informational 0)",
        "2 confirmed by the Scan, 1 need a person to check by hand",
        "2 new, 1 carried over from earlier Scans and seen again",
        "Verdict at 0123456: fail",
        "One more full Scan is needed before this can pass.",
        "Top findings:",
        "SEVERITY",
        "high      confirmed",
        "SQL built from input",
        "src/db.ts:12",
        "needs validation",
        "elise report 000000001-aaaa --full",
    ] {
        assert!(output.stdout.contains(wanted), "{wanted}\n{}", output.stdout);
    }
}

#[test]
fn report_never_calls_a_scan_with_an_incomplete_search_clean() {
    let (engine, runner) = seeded();
    let mut unfinished = scan_json("000000004-dddd", WIDGETS, "acme/widgets", "succeeded");
    unfinished["profileMet"] = json!("none");
    unfinished["summary"] = json!({
        "total": 0,
        "severity": { "critical": 0, "high": 0, "medium": 0, "low": 0, "informational": 0 },
        "needsValidation": 0, "new": 0, "carried": 0, "recheck": null,
    });
    engine.add_scan(unfinished);

    let output = runner.run(&["report", "000000004"], "");
    let shown = json_of(&runner.run(&["report", "000000004", "--json"], ""));

    assert_eq!(output.code, 0, "{}", output.stderr);
    assert!(output.stdout.contains("The search was not complete"), "{}", output.stdout);
    assert!(!output.stdout.contains("No findings recorded"), "{}", output.stdout);
    assert_eq!(shown["scan"]["profileMet"], "none");
}

#[test]
fn report_of_a_second_scan_of_one_commit_says_found_for_the_first_time() {
    let (engine, runner) = seeded();
    engine.set_diff(
        SCAN,
        json!({ "scanId": SCAN, "previousScanId": OLD, "sameCommit": true, "new": [], "stillOpen": [], "regressed": [], "fixed": [], "notRechecked": [] }),
    );

    let text = runner.run(&["report", "000000001"], "").stdout;

    assert!(text.contains("2 found for the first time, 1 carried over from earlier Scans and seen again"), "{text}");
}

#[test]
fn report_and_scan_show_say_a_scan_is_partial() {
    let (engine, runner) = seeded();
    engine.set_file(SCAN, "REPORT.md", b"PARTIAL: money ran out; 7 units were not covered.\n");

    for command in [&["report", "000000001"][..], &["scan", "show", "000000001"][..]] {
        let output = runner.run(command, "");
        assert!(output.stdout.contains("Partial Scan: money ran out"), "{}", output.stdout);
        let shown = json_of(&runner.run(&[command, &["--json"][..]].concat(), ""));
        assert_eq!((&shown["scan"]["partial"], &shown["scan"]["partialReason"]), (&json!(true), &json!("money")));
    }
}

#[test]
fn report_trusts_elises_partial_flag_over_the_report_text() {
    let (engine, runner) = seeded();
    let mut flagged = scan_json(SCAN, WIDGETS, "acme/widgets", "succeeded");
    flagged["scanId"] = json!("000000008-flagged");
    flagged["partial"] = json!(true);
    engine.add_scan(flagged);

    let shown = json_of(&runner.run(&["report", "000000008", "--json"], ""));

    assert_eq!((&shown["scan"]["partial"], &shown["scan"]["partialReason"]), (&json!(true), &Value::Null));
}

#[test]
fn report_says_unknown_when_a_listed_report_md_is_gone() {
    let (engine, runner) = seeded();
    let mut gone = scan_json(SCAN, WIDGETS, "acme/widgets", "succeeded");
    gone["scanId"] = json!("000000009-gone");
    gone["files"] = json!(["REPORT.md"]);
    engine.add_scan(gone);

    let output = runner.run(&["report", "000000009"], "");
    let shown = json_of(&runner.run(&["report", "000000009", "--json"], ""));

    assert!(output.stdout.contains("Partial Scan: unknown"), "{}{}", output.stdout, output.stderr);
    assert_eq!(shown["scan"]["partial"], Value::Null);
}

#[test]
fn report_full_prints_the_whole_report_md_and_json_carries_it() {
    let (_engine, runner) = seeded();

    let text = runner.run(&["report", "latest", "--full"], "");
    let shown = runner.run(&["report", "000000001", "--full", "--json"], "");

    assert_eq!((text.code, text.stdout.as_str()), (0, REPORT));
    assert_eq!(json_of(&shown)["reportMarkdown"], REPORT);
    assert_eq!(json_of(&shown)["scan"]["id"], SCAN);
}

#[test]
fn report_full_of_a_scan_with_no_report_md_exits_1() {
    let (_engine, runner) = seeded();

    let output = runner.run(&["report", "000000002", "--full", "--json"], "");

    assert_eq!(output.code, 1, "{}", output.stdout);
    let failed = json_of(&output);
    assert_eq!((failed["error"]["code"].clone(), failed["error"]["next"].clone()), (json!("no_report"), json!("elise files")));
}

#[test]
fn an_old_scan_without_database_findings_shows_them_through_findings_json() {
    let (engine, runner) = seeded();

    let output = runner.run(&["report", "000000002", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let shown = json_of(&output);
    assert_eq!(titles(&shown, "topFindings"), ["Hard-coded key", "Odd cookie"]);
    assert_eq!(
        shown["summary"],
        json!({
            "total": 2,
            "severity": { "critical": 1, "high": 0, "medium": 0, "low": 1, "informational": 0 },
            "needsValidation": 1,
            "new": null,
            "carried": null,
        })
    );
    assert_eq!(shown["topFindings"][0]["file"], "cfg.ts");
    assert_eq!(shown["topFindings"][0]["fingerprint"], Value::Null);
    assert_eq!(shown["verdict"], Value::Null);
    assert!(engine.access_requests().iter().any(|request| request == &format!("GET /scans/{OLD}/files/findings.json")));
}

#[test]
fn a_scan_that_did_not_succeed_has_no_summary_findings_or_verdict() {
    let (engine, runner) = seeded();

    let shown = json_of(&runner.run(&["report", "000000003", "--json"], ""));
    let text = runner.run(&["report", "000000003"], "");

    assert_eq!((shown["scan"]["status"].clone(), shown["scan"]["error"].clone()), (json!("failed"), json!("The agent ran out of budget")));
    assert_eq!((shown["summary"].clone(), shown["verdict"].clone(), shown["topFindings"].clone()), (Value::Null, Value::Null, json!([])));
    assert!(text.stdout.contains("Status: failed") && text.stdout.contains("Error: The agent ran out of budget"), "{}", text.stdout);
    assert!(!engine.access_requests().iter().any(|request| request.contains("/findings") || request.contains("/verdict")));
}

#[test]
fn findings_of_a_scan_come_worst_first_and_each_filter_narrows_them() {
    let (_engine, runner) = seeded();

    let all = json_of(&runner.run(&["findings", "--scan", "000000001", "--json"], ""));
    let high = json_of(&runner.run(&["findings", "--scan", SCAN, "--severity", "high", "--json"], ""));
    let to_check = json_of(&runner.run(&["findings", "--scan=latest", "--status", "needs_validation", "--json"], ""));

    assert_eq!(all["scanId"], SCAN);
    assert_eq!(titles(&all, "findings"), ["SQL built from input", "Weak token", "Maybe an open redirect"]);
    assert_eq!(titles(&high, "findings"), ["SQL built from input"]);
    assert_eq!(titles(&to_check, "findings"), ["Maybe an open redirect"]);
    assert_eq!(all["findings"][0]["triage"], Value::Null);
}

#[test]
fn findings_json_carries_the_cross_check_verdict_and_null_when_there_is_none() {
    let (engine, runner) = seeded();
    let mut judged = finding_json(SCAN, "acme/widgets", Some("low"), "confirmed", "Judged by a Cross-check");
    judged["crossCheck"] = json!({
        "verdict": "mitigated",
        "citations": [{ "repoId": GADGETS, "file": "src/guard.ts", "line": 7 }],
        "note": "The API checks the owner.",
        "commits": [{ "repoId": GADGETS, "branch": "main", "commit": COMMIT }],
        "repos": [{ "repoId": GADGETS, "repo": "https://github.com/acme/gadgets" }],
        "outOfDate": true,
        "judgedAt": "2026-12-16T10:00:00.000Z",
    });
    engine.add_finding(judged);
    let mut newer = finding_json(SCAN, "acme/widgets", Some("low"), "confirmed", "Judged by a newer Elise");
    newer["crossCheck"] = json!({ "verdict": "contradicted", "citations": [], "note": null, "commits": [], "outOfDate": false });
    engine.add_finding(newer);

    let shown = json_of(&runner.run(&["findings", "--scan", SCAN, "--json"], ""));

    let found = shown["findings"].as_array().unwrap();
    let with = found.iter().find(|finding| finding["title"] == "Judged by a Cross-check").unwrap();
    let without = found.iter().find(|finding| finding["title"] == "Weak token").unwrap();
    assert_eq!(
        with["crossCheck"],
        json!({
            "verdict": "mitigated",
            "citations": [{ "repoId": GADGETS, "file": "src/guard.ts", "line": 7 }],
            "note": "The API checks the owner.",
            "commits": [{ "repoId": GADGETS, "branch": "main", "commit": COMMIT }],
            "repos": [{ "repoId": GADGETS, "repo": "https://github.com/acme/gadgets" }],
            "outOfDate": true,
        })
    );
    let from_newer = found.iter().find(|finding| finding["title"] == "Judged by a newer Elise").unwrap();
    assert_eq!(from_newer["crossCheck"]["verdict"], "unverified");
    assert_eq!(without["crossCheck"], Value::Null);
}

#[test]
fn findings_of_an_old_scan_filter_the_findings_json_the_same_way() {
    let (_engine, runner) = seeded();

    let all = json_of(&runner.run(&["findings", "--scan", "000000002", "--json"], ""));
    let low = json_of(&runner.run(&["findings", "--scan", "000000002", "--severity", "low", "--json"], ""));
    let confirmed = json_of(&runner.run(&["findings", "--scan", "000000002", "--status", "confirmed", "--json"], ""));

    assert_eq!(titles(&all, "findings"), ["Hard-coded key", "Odd cookie", "Dead code"]);
    assert_eq!(all["findings"][2]["status"], "rejected");
    assert_eq!(titles(&low, "findings"), ["Odd cookie"]);
    assert_eq!(titles(&confirmed, "findings"), ["Hard-coded key"]);
}

#[test]
fn findings_without_a_scan_asks_the_engine_for_the_latest_findings_of_the_repo() {
    let (engine, runner) = seeded();

    let shown = json_of(&runner.run(&["findings", "--repo", "acme/widgets", "--severity", "low", "--json"], ""));
    let text = runner.run(&["findings"], "");

    assert_eq!(shown["scanId"], Value::Null);
    assert_eq!(titles(&shown, "findings"), ["Weak token"]);
    let asked = engine.access_requests().into_iter().find(|request| request.starts_with("GET /findings?")).unwrap();
    for wanted in ["repo=https%3A%2F%2Fgithub.com%2Facme%2Fwidgets", "severity=low", "limit=100"] {
        assert!(asked.contains(wanted), "{wanted}: {asked}");
    }
    assert!(!asked.contains("scanId"), "{asked}");
    assert!(text.stdout.lines().next().unwrap().contains("REPO"), "{}", text.stdout);
    assert!(text.stdout.contains("acme/widgets") && text.stdout.contains("Weak token"), "{}", text.stdout);
}

#[test]
fn findings_pages_through_every_finding() {
    let (engine, runner) = seeded();
    for number in 0..120 {
        engine.add_finding(finding_json(SCAN, "acme/widgets", Some("low"), "confirmed", &format!("More {number}")));
    }

    let shown = json_of(&runner.run(&["findings", "--scan", SCAN, "--json"], ""));

    assert_eq!(shown["findings"].as_array().unwrap().len(), 123);
}

#[test]
fn findings_with_nothing_to_show_says_that_is_not_proof() {
    let (_engine, runner) = seeded();

    let output = runner.run(&["findings", "--scan", "000000001", "--severity", "critical"], "");

    assert_eq!(output.code, 0, "{}", output.stderr);
    assert!(output.stdout.contains("not proof the code is safe"), "{}", output.stdout);
}

#[test]
fn findings_without_a_scan_to_read_says_so_and_not_that_none_were_found() {
    let (engine, runner) = seeded();
    let asked = ["findings", "--repo", "acme/gadgets"];
    let asked_json = ["findings", "--repo", "acme/gadgets", "--json"];

    let unsaid = runner.run(&asked, "");
    engine.set_findings_scanned(true);
    let clean = runner.run(&asked, "");
    engine.set_findings_scanned(false);
    let unread = runner.run(&asked, "");
    let all = runner.run(&["findings", "--severity", "informational"], "");
    let shown = json_of(&runner.run(&asked_json, ""));

    for output in [&unsaid, &clean] {
        assert!(output.stdout.contains("No findings recorded"), "{}", output.stdout);
    }
    assert!(
        unread.stdout.contains("No Scan to read") && unread.stdout.contains("acme/gadgets has no successful Scan"),
        "{}",
        unread.stdout
    );
    assert!(!unread.stdout.contains("No findings recorded"), "{}", unread.stdout);
    assert!(all.stdout.contains("no repo has a successful Scan"), "{}", all.stdout);
    assert_eq!(shown["scanned"], false);
}

fn branch_list() -> (Engine, Runner) {
    let engine = Engine::start();
    for (title, severity, open, latest, decision) in [
        ("Seen again", "high", true, "seen", None),
        ("Gone on a second look", "medium", true, "checked_not_found", None),
        ("Not looked at", "low", true, "not_rechecked", None),
        ("Decided", "low", false, "not_rechecked", Some("false_positive")),
    ] {
        let mut finding = finding_json(SCAN, "acme/widgets", Some(severity), "confirmed", title);
        finding["open"] = json!(open);
        finding["latestScan"] = json!(latest);
        finding["triage"] = json!(decision.map(|status| json!({ "status": status, "note": null })));
        engine.add_finding(finding);
    }
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access("read")));
    (engine, runner)
}

#[test]
fn findings_open_keeps_what_elise_counts_as_open_and_says_what_the_latest_scan_did_not_see() {
    let (_engine, runner) = branch_list();

    let open = runner.run(&["findings", "--open"], "");
    let all = runner.run(&["findings"], "");
    let shown = json_of(&runner.run(&["findings", "--open", "--json"], ""));

    assert_eq!(titles(&shown, "findings"), ["Seen again", "Gone on a second look", "Not looked at"]);
    let facts: Vec<(&Value, &Value)> =
        shown["findings"].as_array().unwrap().iter().map(|finding| (&finding["open"], &finding["latestScan"])).collect();
    assert_eq!(
        facts,
        [(&json!(true), &json!("seen")), (&json!(true), &json!("checked_not_found")), (&json!(true), &json!("not_rechecked"))]
    );
    let line_of = |title: &str| open.stdout.lines().find(|line| line.contains(title)).unwrap_or_default().to_string();
    assert!(!line_of("Seen again").contains("not "), "{}", open.stdout);
    assert!(line_of("Gone on a second look").contains("checked, not found"), "{}", open.stdout);
    assert!(line_of("Not looked at").contains("not re-checked"), "{}", open.stdout);
    assert!(!open.stdout.contains("Decided"), "{}", open.stdout);
    assert!(all.stdout.contains("Decided"), "{}", all.stdout);
    for output in [&open, &all] {
        assert_eq!(output.stdout.lines().last(), Some("3 open, 2 of them not seen by the latest Scan."), "{}", output.stdout);
    }
}

#[test]
fn a_latest_scan_answer_this_version_does_not_know_does_not_read_as_seen() {
    let (engine, runner) = branch_list();
    let mut finding = finding_json(SCAN, "acme/widgets", Some("low"), "confirmed", "Newer answer");
    finding["open"] = json!(true);
    finding["latestScan"] = json!("file_removed");
    engine.add_finding(finding);

    let output = runner.run(&["findings"], "");

    let line = output.stdout.lines().find(|line| line.contains("Newer answer")).unwrap_or_default();
    assert!(line.contains("unknown"), "{}{}", output.stdout, output.stderr);
}

#[test]
fn a_cut_list_gives_no_open_count() {
    let (engine, runner) = branch_list();
    for number in 0..5000 {
        let mut finding = finding_json(SCAN, "acme/widgets", Some("low"), "confirmed", &format!("More {number}"));
        finding["open"] = json!(true);
        engine.add_finding(finding);
    }

    let open = runner.run(&["findings", "--open", "--json"], "");
    let all = runner.run(&["findings"], "");

    assert_eq!((open.code, json_of(&open)["error"]["code"].clone()), (1, json!("list_cut")));
    let last = all.stdout.lines().last().unwrap_or_default();
    assert!(last.contains("list is cut") && !last.contains(" open"), "{last}");
}

#[test]
fn findings_open_is_refused_with_a_scan_and_when_elise_does_not_say_what_is_open() {
    let (_engine, runner) = seeded();

    let of_scan = runner.run(&["findings", "--open", "--scan", SCAN], "");
    let old_engine = runner.run(&["findings", "--open", "--json"], "");

    assert_eq!(of_scan.code, 2, "{}", of_scan.stdout);
    assert!(of_scan.stderr.contains("one Scan's Findings are not the Repo's open count"), "{}", of_scan.stderr);
    let failed = json_of(&old_engine);
    assert_eq!((old_engine.code, failed["error"]["code"].clone()), (1, json!("open_unknown")), "{}", old_engine.stdout);
    assert!(failed.get("findings").is_none(), "{failed}");
}

#[test]
fn findings_refuses_a_filter_value_it_does_not_know() {
    let (_engine, runner) = seeded();

    let severity = runner.run(&["findings", "--severity", "urgent", "--json"], "");
    let status = runner.run(&["findings", "--status", "rejected"], "");
    let missing = runner.run(&["findings", "--scan"], "");

    assert_eq!((severity.code, json_of(&severity)["error"]["code"].clone()), (2, json!("usage")));
    assert_eq!(status.code, 2);
    assert!(status.stderr.contains("confirmed, needs_validation"), "{}", status.stderr);
    assert_eq!(missing.code, 2);
}

#[test]
fn files_lists_what_the_scan_saved_and_get_writes_the_bytes_to_stdout() {
    let (_engine, runner) = seeded();

    let listed = json_of(&runner.run(&["files", "000000001", "--json"], ""));
    let text = runner.run(&["files", "000000001"], "");
    let got = runner.run(&["files", "get", "000000001", "REPORT.md"], "");

    assert_eq!(listed["scanId"], SCAN);
    assert_eq!(listed["files"][0], json!({ "name": "REPORT.md", "sizeBytes": REPORT.len(), "contentType": "text/markdown" }));
    assert_eq!(listed["files"].as_array().unwrap().len(), 3);
    assert!(
        text.stdout.contains("REPORT.md") && text.stdout.contains("text/markdown") && text.stdout.contains("scan.bin"),
        "{}",
        text.stdout
    );
    assert_eq!((got.code, got.stdout.as_str()), (0, REPORT));
}

#[test]
fn files_get_saves_to_a_path_or_into_a_folder_and_keeps_binary_bytes() {
    let (_engine, runner) = seeded();
    let folder = support::temp_home();
    let file = folder.join("out.md");

    let saved = runner.run(&["files", "get", SCAN, "REPORT.md", "--out", file.to_str().unwrap(), "--json"], "");
    let into = runner.run(&["files", "get", SCAN, "scan.bin", "--out", folder.to_str().unwrap()], "");

    assert_eq!(saved.code, 0, "{}{}", saved.stdout, saved.stderr);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), REPORT);
    let shown = json_of(&saved);
    assert_eq!(
        (shown["name"].clone(), shown["bytes"].clone(), shown["path"].clone()),
        (json!("REPORT.md"), json!(REPORT.len()), json!(file.display().to_string()))
    );
    assert_eq!(into.code, 0, "{}", into.stderr);
    assert_eq!(std::fs::read(folder.join("scan.bin")).unwrap(), [0, 159, 146, 150]);
    assert!(into.stdout.contains("Saved 4 bytes"), "{}", into.stdout);
}

#[test]
fn files_get_does_not_print_binary_to_a_terminal_or_into_json() {
    let (_engine, mut runner) = seeded();
    runner.env.push(("ELISE_TEST_TERMINAL", "1".to_string()));

    let terminal = runner.run(&["files", "get", SCAN, "scan.bin"], "");
    let text_on_terminal = runner.run(&["files", "get", SCAN, "REPORT.md"], "");
    let json = runner.run(&["files", "get", SCAN, "scan.bin", "--json"], "");
    let text_json = runner.run(&["files", "get", SCAN, "REPORT.md", "--json"], "");

    assert_eq!(terminal.code, 2, "{}", terminal.stdout);
    assert!(terminal.stdout.is_empty() && terminal.stderr.contains("--out"), "{}", terminal.stderr);
    assert_eq!(text_on_terminal.stdout, REPORT);
    assert_eq!((json.code, json_of(&json)["error"]["code"].clone()), (2, json!("binary_needs_out")));
    assert_eq!(json_of(&text_json)["content"], REPORT);
}

#[test]
fn files_get_of_a_file_the_scan_did_not_save_exits_1_and_lists_the_files() {
    let (engine, runner) = seeded();

    let output = runner.run(&["files", "get", SCAN, "NOTES.md", "--json"], "");
    let slash = runner.run(&["files", "get", SCAN, "../REPORT.md"], "");
    let no_name = runner.run(&["files", "get", SCAN], "");

    assert_eq!(output.code, 1, "{}", output.stdout);
    let failed = json_of(&output);
    assert_eq!(failed["error"]["code"], "file_not_found");
    assert!(failed["error"]["message"].as_str().unwrap().contains("REPORT.md, findings.json, scan.bin"), "{failed}");
    assert!(!engine.access_requests().iter().any(|request| request.contains("NOTES.md")));
    assert_eq!(slash.code, 2);
    assert_eq!(no_name.code, 2);
}

#[test]
fn diff_shows_what_changed_and_json_is_the_engine_answer() {
    let (_engine, runner) = seeded();

    let shown = json_of(&runner.run(&["diff", "000000001", "--json"], ""));
    let text = runner.run(&["diff", "000000001"], "");
    let first = runner.run(&["diff", "000000002"], "");

    assert_eq!((shown["scanId"].clone(), shown["previousScanId"].clone()), (json!(SCAN), json!("000000000-zzzz")));
    assert_eq!(titles(&shown, "new"), ["SQL built from input"]);
    assert_eq!(titles(&shown, "fixed"), ["Old header"]);
    assert_eq!(shown["ok"], true);
    for wanted in [
        "compared with 000000000-zzzz",
        "New (1):",
        "  high  SQL built from input  src/db.ts:12",
        "Checked, not found (1):",
        "  low  Old header  -",
    ] {
        assert!(text.stdout.contains(wanted), "{wanted}\n{}", text.stdout);
    }
    assert!(!text.stdout.contains("Still open"), "{}", text.stdout);
    assert!(first.stdout.contains("no earlier Scan to compare with"), "{}", first.stdout);
}

#[test]
fn diff_of_a_fix_check_shows_the_three_answers_against_the_first_scan_and_never_says_fixed() {
    let (engine, runner) = seeded();
    let entry = |print: &str, title: &str| json!({ "fingerprint": print, "status": "confirmed", "severity": "high", "title": title, "class": "injection", "file": "src/db.ts", "line": 12 });
    engine.set_diff(
        SCAN,
        json!({
            "scanId": SCAN,
            "previousScanId": OLD,
            "new": [entry("n1", "Added by the fix")],
            "stillOpen": [entry("a1", "SQL built from input"), entry("s1", "Decided before")],
            "regressed": [],
            "fixed": [],
            "notRechecked": [entry("c1", "Weak token")],
            "fixCheck": {
                "firstScanId": OLD,
                "foundAgain": [entry("a1", "SQL built from input")],
                "notFound": [entry("b1", "Open redirect")],
                "notRechecked": [entry("c1", "Weak token")],
            },
        }),
    );

    let shown = json_of(&runner.run(&["diff", "000000001", "--json"], ""));
    let text = runner.run(&["diff", "000000001"], "");

    assert_eq!(titles(&shown["fixCheck"], "notFound"), ["Open redirect"]);
    let wanted = format!(
        "Scan {SCAN} is a fix check of {OLD}\nFound again (1):\n  high  SQL built from input  src/db.ts:12\nNot found (1):\n  high  Open redirect  src/db.ts:12\nElise looked again and did not find it. Elise still lists it as open.\nNot re-checked (1):\n  high  Weak token  src/db.ts:12\nNew (1):\n  high  Added by the fix  src/db.ts:12\nAlso reported, seen before on that branch (1):\n  high  Decided before  src/db.ts:12\n"
    );
    assert_eq!(text.stdout, wanted, "{}", text.stderr);
}

#[test]
fn diff_of_a_verify_only_fix_check_shows_fix_seen_still_there_and_cant_tell_with_the_evidence() {
    let (engine, runner) = seeded();
    let entry = |print: &str, title: &str, extra: serde_json::Value| {
        let mut entry = json!({ "fingerprint": print, "status": "confirmed", "severity": "high", "title": title, "class": "injection", "file": "src/db.ts", "line": 12 });
        entry.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        entry
    };
    engine.set_diff(
        SCAN,
        json!({
            "scanId": SCAN, "previousScanId": OLD, "new": [], "stillOpen": [], "regressed": [], "fixed": [], "notRechecked": [],
            "fixCheck": {
                "firstScanId": OLD,
                "foundAgain": [], "notFound": [], "notRechecked": [],
                "answers": [
                    entry("c1", "Weak token", json!({ "answer": "cant_tell", "reason": "not reached" })),
                    entry("a1", "SQL built from input", json!({ "answer": "still_there" })),
                    entry("b1", "Open redirect", json!({ "answer": "fix_seen", "fix": { "file": "src/guard.ts", "line": 4 } })),
                ],
            },
        }),
    );

    let text = runner.run(&["diff", "000000001"], "");

    let wanted = format!(
        "Scan {SCAN} is a fix check of {OLD}\nIt looked for no new problems.\nFix seen (1):\n  high  Open redirect  src/db.ts:12\n      stopped by src/guard.ts:4\nElise still lists it as open until you decide it.\nStill there (1):\n  high  SQL built from input  src/db.ts:12\nCan't tell (1):\n  high  Weak token  src/db.ts:12\n      not reached\n"
    );
    assert_eq!(text.stdout, wanted, "{}", text.stderr);
}

#[test]
fn a_verify_only_fix_check_shows_no_findings_count_and_says_it_did_not_look_for_new_problems() {
    let (engine, runner) = seeded();
    let id = "000000004-dddd";
    let mut scan = scan_json(id, WIDGETS, "acme/widgets", "succeeded");
    scan["commitSha"] = json!(COMMIT);
    scan["verifyOnly"] = json!(true);
    scan["summary"] = Value::Null;
    scan["files"] = json!(["REPORT.md", "findings.json"]);
    engine.add_scan(scan);
    engine.set_file(id, "findings.json", b"[]");

    for command in [&["report", "000000004"][..], &["findings", "--scan", "000000004"], &["scan", "show", "000000004"]] {
        let text = runner.run(command, "");
        let shown = json_of(&runner.run(&[command, &["--json"][..]].concat(), ""));

        assert!(text.stdout.contains("it did not look for new problems"), "{command:?}: {}{}", text.stdout, text.stderr);
        for unwanted in ["Findings:", "critical", "No findings", "Verdict"] {
            assert!(!text.stdout.contains(unwanted), "{command:?} {unwanted}: {}", text.stdout);
        }
        assert!(shown["summary"].is_null() && shown["verdict"].is_null(), "{command:?}: {shown}");
    }
}

#[test]
fn diff_of_two_scans_of_one_commit_names_the_differences_between_the_scans() {
    let (engine, runner) = seeded();
    let entry = |print: &str, title: &str| json!({ "fingerprint": print, "status": "confirmed", "severity": "high", "title": title, "class": "injection", "file": "src/db.ts", "line": 12 });
    let plain = json!({
        "scanId": SCAN, "previousScanId": OLD, "sameCommit": true,
        "new": [entry("n1", "Missed the first time")], "stillOpen": [], "regressed": [],
        "fixed": [entry("g1", "Old header")], "notRechecked": [],
    });
    let mut checked = plain.clone();
    checked["fixCheck"] = json!({ "firstScanId": OLD, "foundAgain": [], "notFound": [entry("g1", "Old header")], "notRechecked": [] });

    for (diff, after_disagree) in [(plain, ""), (checked, "Elise still lists them as open.\n")] {
        engine.set_diff(SCAN, diff);

        let text = runner.run(&["diff", "000000001"], "").stdout;

        assert!(text.contains("Found for the first time (1):\n"), "{text}");
        assert!(text.contains(&format!("Scans disagree (1):\n  high  Old header  src/db.ts:12\n{after_disagree}")), "{text}");
        for unwanted in ["New (", "Checked, not found", "Not found ("] {
            assert!(!text.contains(unwanted), "{unwanted}\n{text}");
        }
    }
}

#[test]
fn verdict_judges_the_latest_commit_of_the_default_branch() {
    let (engine, runner) = seeded();

    let shown = json_of(&runner.run(&["verdict", "acme/widgets", "--json"], ""));
    let text = runner.run(&["verdict", "acme/widgets"], "");

    assert_eq!(shown["repo"], json!({ "id": WIDGETS, "name": "acme/widgets" }));
    assert_eq!(shown["branch"], "main");
    assert_eq!(shown["verdict"], verdict_json(COMMIT, "fail"));
    for wanted in [
        "Verdict on main at 0123456: fail",
        "One more full Scan is needed before this can pass.",
        "Scans counted: 1 of 2 needed",
        "high 1, medium 2",
        "1 need a person to check by hand",
    ] {
        assert!(text.stdout.contains(wanted), "{wanted}\n{}", text.stdout);
    }
    assert!(engine.access_requests().iter().any(|request| request == &format!("GET /repos/{WIDGETS}/verdict?commit={COMMIT}")));
}

#[test]
fn verdict_takes_a_commit_and_says_when_there_is_none_to_judge() {
    let (_engine, runner) = seeded();
    let other = "f".repeat(40);

    let unknown = runner.run(&["verdict", "acme/widgets", "--commit", &other, "--json"], "");
    let known = json_of(&runner.run(&["verdict", "acme/widgets", "--commit", &COMMIT.to_uppercase(), "--json"], ""));
    let none = runner.run(&["verdict", "acme/gadgets", "--json"], "");
    let short = runner.run(&["verdict", "acme/widgets", "--commit", "0123456", "--json"], "");

    assert_eq!((unknown.code, json_of(&unknown)["error"]["code"].clone()), (1, json!("not_found")));
    assert_eq!((known["branch"].clone(), known["verdict"]["commit"].clone()), (Value::Null, json!(COMMIT)));
    let failed = json_of(&none);
    assert_eq!((none.code, failed["error"]["code"].clone()), (1, json!("no_commit")));
    assert_eq!((short.code, json_of(&short)["error"]["code"].clone()), (2, json!("usage")));
}

#[test]
fn needs_review_reaches_json_and_text_as_sent_with_exit_0_as_releases_up_to_0_22_0_do_so_a_check_for_pass_refuses_it() {
    let (engine, runner) = seeded();
    engine.set_verdict(WIDGETS, COMMIT, verdict_json(COMMIT, "needs_review"));

    let shown = runner.run(&["verdict", "acme/widgets", "--json"], "");
    let text = runner.run(&["verdict", "acme/widgets"], "");

    assert_eq!((shown.code, text.code), (0, 0), "{}{}", shown.stderr, text.stderr);
    assert_eq!(json_of(&shown)["verdict"]["verdict"], "needs_review");
    assert!(text.stdout.contains("Verdict on main at 0123456: needs_review"), "{}", text.stdout);
}

#[test]
fn a_needs_review_verdict_says_what_to_do() {
    let (engine, runner) = seeded();
    engine.set_verdict(WIDGETS, COMMIT, verdict_json(COMMIT, "needs_review"));

    for command in ["verdict", "repo"] {
        let text = runner.run(&[command, "acme/widgets"], "");
        let help = runner.run(&["help", command], "");

        assert!(text.stdout.contains("Check each unproven problem by hand before you ship."), "{command}: {}", text.stdout);
        assert!(help.stdout.contains("needs_review"), "{command}: {}", help.stdout);
    }
}

#[test]
fn a_name_that_fits_no_repo_or_scan_fails_like_the_other_commands() {
    let (_engine, runner) = seeded();

    let repo = runner.run(&["verdict", "acme/nothing", "--json"], "");
    let missing = runner.run(&["report", "0fffffff", "--json"], "");
    let short = runner.run(&["diff", "0fff", "--json"], "");
    let none = runner.run(&["files"], "");

    assert_eq!((repo.code, json_of(&repo)["error"]["code"].clone()), (1, json!("repo_not_found")));
    assert_eq!((missing.code, json_of(&missing)["error"]["code"].clone()), (1, json!("scan_not_found")));
    assert_eq!((short.code, json_of(&short)["error"]["code"].clone()), (2, json!("bad_scan_id")));
    assert_eq!(none.code, 2);
}

#[test]
fn every_command_needs_cli_access_and_reads_with_the_read_scope() {
    let engine = Engine::start();
    let bare = Runner::new(&engine);
    let (_seeded, runner) = seeded();
    let commands: [&[&str]; 5] = [
        &["report", "latest", "--json"],
        &["findings", "--json"],
        &["files", "latest", "--json"],
        &["diff", "latest", "--json"],
        &["verdict", "acme/widgets", "--json"],
    ];

    for args in commands {
        let none = bare.run(args, "");
        let read = runner.run(args, "");

        assert_eq!((none.code, json_of(&none)["error"]["code"].clone()), (3, json!("no_cli_access")), "{args:?}");
        assert_eq!(read.code, 0, "{args:?}: {}{}", read.stdout, read.stderr);
    }
}

#[test]
fn no_command_prints_the_token() {
    let (engine, runner) = seeded();
    let token = engine.access_tokens().remove(0);

    for args in [&["report", "latest", "--full"][..], &["findings", "--scan", SCAN], &["diff", SCAN], &["verdict", "acme/widgets"]] {
        let output = runner.run(args, "");

        assert!(!output.stdout.contains(&token) && !output.stderr.contains(&token), "{args:?}");
    }
}

const SHORT_BYTES_PER_FINDING: usize = 250;

fn keys_of(value: &Value) -> Vec<String> {
    let mut keys: Vec<String> = value.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    keys
}

#[test]
fn findings_json_without_the_new_flags_is_unchanged() {
    let (_engine, runner) = seeded();

    let shown = json_of(&runner.run(&["findings", "--scan", SCAN, "--severity", "high", "--json"], ""));

    assert_eq!(
        shown,
        json!({
            "schemaVersion": 1,
            "ok": true,
            "exitCode": 0,
            "scanId": SCAN,
            "scanned": null,
            "cut": false,
            "findings": [{
                "scanId": SCAN,
                "repo": "acme/widgets",
                "fingerprint": "ab".repeat(32),
                "status": "confirmed",
                "severity": "high",
                "title": "SQL built from input",
                "class": "injection",
                "file": "src/db.ts",
                "line": 12,
                "actor": "an anonymous visitor",
                "impact": "Reads any row",
                "evidence": "The query joins request text",
                "fix": "Use a parameter",
                "needs": null,
                "triage": null,
                "crossCheck": null,
                "open": null,
                "latestScan": null,
            }],
        })
    );
}

#[test]
fn fields_short_keeps_seven_keys_per_finding_and_the_envelope() {
    let (_engine, runner) = seeded();

    let shown = json_of(&runner.run(&["findings", "--scan", SCAN, "--fields", "short", "--json"], ""));

    let findings = shown["findings"].as_array().unwrap();
    assert_eq!(findings.len(), 3);
    for finding in findings {
        assert_eq!(keys_of(finding), ["file", "fingerprint", "line", "open", "severity", "status", "title"], "{shown}");
    }
    assert_eq!(
        (&shown["schemaVersion"], &shown["ok"], &shown["exitCode"], &shown["scanId"]),
        (&json!(1), &json!(true), &json!(0), &json!(SCAN))
    );
    assert_eq!(shown["cut"], false);
    assert!(shown.get("total").is_none() && shown.get("truncated").is_none());
}

#[test]
fn fields_names_any_top_level_fields_of_a_finding() {
    let (_engine, runner) = seeded();

    let shown = json_of(&runner.run(&["findings", "--scan", SCAN, "--fields", "title,fix", "--json"], ""));

    assert_eq!(keys_of(&shown["findings"][0]), ["fix", "title"]);
}

#[test]
fn a_short_finding_stays_under_its_byte_budget() {
    let (_engine, runner) = seeded();

    let shown = json_of(&runner.run(&["findings", "--scan", SCAN, "--fields", "short", "--json"], ""));

    for finding in shown["findings"].as_array().unwrap() {
        let bytes = finding.to_string().len();
        assert!(bytes < SHORT_BYTES_PER_FINDING, "{bytes} bytes: {finding}");
    }
}

#[test]
fn limit_keeps_the_worst_first_and_says_how_many_there_were() {
    let (_engine, runner) = seeded();

    let cut = json_of(&runner.run(&["findings", "--scan", SCAN, "--limit", "2", "--json"], ""));
    let whole = json_of(&runner.run(&["findings", "--scan", SCAN, "--limit", "3", "--json"], ""));

    assert_eq!(titles(&cut, "findings"), ["SQL built from input", "Weak token"]);
    assert_eq!((&cut["total"], &cut["truncated"]), (&json!(3), &json!(true)));
    assert_eq!(titles(&whole, "findings").len(), 3);
    assert_eq!((&whole["total"], &whole["truncated"]), (&json!(3), &json!(false)));
}

#[test]
fn limit_counts_after_the_filters_and_leaves_the_exit_code() {
    let (_engine, runner) = seeded();

    let output = runner.run(&["findings", "--scan", SCAN, "--status", "confirmed", "--limit", "1", "--fields", "short", "--json"], "");

    let shown = json_of(&output);
    assert_eq!((output.code, &shown["exitCode"], &shown["total"], &shown["truncated"]), (0, &json!(0), &json!(2), &json!(true)));
    assert_eq!(titles(&shown, "findings"), ["SQL built from input"]);
}

#[test]
fn the_open_count_after_a_limit_counts_the_whole_list() {
    let (_engine, runner) = branch_list();

    let output = runner.run(&["findings", "--open", "--limit", "1"], "");

    assert!(output.stdout.contains("Seen again") && !output.stdout.contains("Not looked at"), "{}", output.stdout);
    assert_eq!(output.stdout.lines().last(), Some("3 open, 2 of them not seen by the latest Scan."), "{}", output.stdout);
}

fn open_counts(shown: &Value) -> Value {
    let mut counts = json!({ "critical": 0, "high": 0, "medium": 0, "low": 0, "informational": 0, "unrated": 0 });
    for finding in shown["findings"].as_array().unwrap() {
        let key = finding["severity"].as_str().unwrap_or("unrated").to_string();
        counts[&key] = json!(counts[&key].as_u64().unwrap() + 1);
    }
    counts
}

fn summary_list() -> (Engine, Runner) {
    let (engine, runner) = branch_list();
    engine.add_repo(repo_json(GADGETS, "github", None, "acme/gadgets"));
    let mut unrated = finding_json(SCAN, "acme/gadgets", None, "needs_validation", "Nobody rated this");
    unrated["open"] = json!(true);
    unrated["latestScan"] = json!("checked_not_found");
    engine.add_finding(unrated);
    (engine, runner)
}

#[test]
fn findings_summary_counts_what_open_lists_per_severity_and_not_seen() {
    let (_engine, runner) = summary_list();

    let listed = json_of(&runner.run(&["findings", "--open", "--json"], ""));
    let output = runner.run(&["findings", "--summary", "--json"], "");

    let shown = json_of(&output);
    let not_seen = listed["findings"].as_array().unwrap().iter().filter(|f| f["latestScan"] != "seen").count();
    assert_eq!(output.code, 0, "{}", output.stderr);
    assert_eq!(shown["summary"], json!({ "open": open_counts(&listed), "notSeen": not_seen, "repos": 2 }), "{shown}");
    assert_eq!(shown["summary"]["open"]["unrated"], 1);
    assert_eq!(shown["summary"]["notSeen"], 3);
    assert!(shown.get("findings").is_none(), "{shown}");
}

#[test]
fn findings_summary_counts_only_repos_that_have_an_open_finding() {
    let (engine, runner) = summary_list();
    let mut decided = finding_json(SCAN, "acme/gizmos", Some("high"), "confirmed", "Decided long ago");
    decided["open"] = json!(false);
    decided["latestScan"] = json!("seen");
    decided["triage"] = json!({ "status": "false_positive", "note": null });
    engine.add_finding(decided);

    let shown = json_of(&runner.run(&["findings", "--summary", "--json"], ""));
    let text = runner.run(&["findings", "--summary"], "");

    assert_eq!(shown["summary"]["repos"], 2, "{shown}");
    assert!(text.stdout.contains("in 2 repos"), "{}", text.stdout);
}

#[test]
fn findings_summary_narrows_with_repo_and_severity() {
    let (_engine, runner) = summary_list();

    let by_repo = json_of(&runner.run(&["findings", "--summary", "--repo", "acme/gadgets", "--json"], ""));
    let by_severity = json_of(&runner.run(&["findings", "--summary", "--severity", "high", "--json"], ""));

    assert_eq!(by_repo["summary"]["open"]["unrated"], 1, "{by_repo}");
    assert_eq!((&by_repo["summary"]["open"]["high"], &by_repo["summary"]["repos"]), (&json!(0), &json!(1)), "{by_repo}");
    assert_eq!(
        by_severity["summary"]["open"],
        json!({ "critical": 0, "high": 1, "medium": 0, "low": 0, "informational": 0, "unrated": 0 })
    );
    assert_eq!(by_severity["summary"]["notSeen"], 0);
}

#[test]
fn findings_summary_prints_a_few_lines_without_json() {
    let (_engine, runner) = summary_list();

    let output = runner.run(&["findings", "--summary"], "");

    assert_eq!(output.code, 0, "{}", output.stderr);
    for wanted in ["critical 0", "high 1", "medium 1", "low 1", "unrated 1", "3 of them not seen", "2 repos"] {
        assert!(output.stdout.contains(wanted), "{wanted}: {}", output.stdout);
    }
    assert!(output.stdout.lines().count() <= 4, "{}", output.stdout);
}

#[test]
fn findings_summary_does_not_go_with_scan_fields_or_limit() {
    let (_engine, runner) = summary_list();

    for extra in [["--scan", SCAN], ["--fields", "short"], ["--limit", "1"]] {
        let output = runner.run(&["findings", "--summary", extra[0], extra[1], "--json"], "");
        assert_eq!((output.code, json_of(&output)["error"]["code"].clone()), (2, json!("usage")), "{extra:?}");
    }
}
