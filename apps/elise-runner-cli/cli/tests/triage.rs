use crate::support;

use serde_json::{json, Value};
use support::{finding_json, repo_json, scan_json, Engine, Output, Runner};

const WIDGETS: &str = "a1111111-1111-4111-8111-111111111111";
const SCAN: &str = "000000001-aaaa";
const FINGERPRINT: &str = "abababababababababababababababababababababababababababababababab";

fn seeded(scope: &str) -> (Engine, Runner) {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_scan(scan_json(SCAN, WIDGETS, "acme/widgets", "succeeded"));
    engine.add_finding(finding_json(SCAN, "acme/widgets", Some("high"), "confirmed", "SQL built from input"));
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access(scope)));
    (engine, runner)
}

fn json_of(output: &Output) -> Value {
    serde_json::from_str(&output.stdout).unwrap_or_else(|why| panic!("{why}: {}{}", output.stdout, output.stderr))
}

#[test]
fn each_status_is_recorded_and_findings_shows_it() {
    for (given, saved) in [("fixed", "fixed"), ("false-positive", "false_positive")] {
        let (engine, runner) = seeded("start");

        let output = runner.run(&["triage", "abababab", "--status", given, "--json"], "");

        assert_eq!(output.code, 0, "{}", output.stderr);
        assert_eq!(json_of(&output)["triage"]["status"], saved);
        let sent = engine.triage_puts();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0]["repo"], "https://github.com/acme/widgets");
        assert_eq!(sent[0]["fingerprint"], FINGERPRINT);
        assert_eq!(sent[0]["status"], saved);
        assert!(engine.reason_checks().is_empty(), "only an accepted risk runs the check");
        let listed = runner.run(&["findings", "--json"], "");
        assert_eq!(json_of(&listed)["findings"][0]["triage"]["status"], saved);
    }
}

#[test]
fn an_accepted_risk_with_a_reason_is_checked_then_saved() {
    let (engine, runner) = seeded("start");

    let output = runner
        .run(&["triage", FINGERPRINT, "--status", "accepted-risk", "--reason", "internal tool, no secrets", "--days", "30", "--json"], "");

    assert_eq!(output.code, 0, "{}", output.stderr);
    let shown = json_of(&output);
    assert_eq!(shown["triage"]["status"], "accepted_risk");
    assert_eq!(shown["triage"]["acceptedUntil"], "2026-12-28T10:00:00.000Z");
    assert_eq!(shown["warning"], Value::Null);
    assert_eq!(engine.reason_checks()[0]["note"], "internal tool, no secrets");
    let sent = &engine.triage_puts()[0];
    assert_eq!((sent["status"].clone(), sent["note"].clone()), (json!("accepted_risk"), json!("internal tool, no secrets")));
    assert_eq!(sent["acceptDays"], 30);
    assert!(sent.get("signalId").is_none());
}

#[test]
fn the_human_output_shows_when_an_accepted_risk_expires() {
    let (_engine, runner) = seeded("start");

    let output = runner.run(&["triage", "abababab", "--status", "accepted-risk", "--reason", "internal tool", "--days", "7"], "");

    assert_eq!(output.code, 0, "{}", output.stderr);
    assert!(output.stdout.contains("until 2026-12-05"), "{}", output.stdout);
}

#[test]
fn an_accepted_risk_without_days_exits_2_and_sends_nothing() {
    let (engine, runner) = seeded("start");

    let output = runner.run(&["triage", "abababab", "--status", "accepted-risk", "--reason", "internal tool", "--json"], "");

    assert_eq!(output.code, 2);
    assert_eq!(json_of(&output)["error"]["code"], "needs_days");
    assert!(engine.triage_puts().is_empty() && engine.reason_checks().is_empty());
}

#[test]
fn days_on_any_other_status_exits_2_and_sends_nothing() {
    let (engine, runner) = seeded("start");

    let output = runner.run(&["triage", "abababab", "--status", "fixed", "--days", "7", "--json"], "");

    assert_eq!(output.code, 2);
    assert_eq!(json_of(&output)["error"]["code"], "days_not_allowed");
    assert!(engine.triage_puts().is_empty());
}

#[test]
fn days_outside_one_to_the_maximum_are_refused_before_anything_is_sent() {
    let (engine, runner) = seeded("start");

    for days in ["0", "91", "-3", "abc", "7.5"] {
        let output = runner.run(&["triage", "abababab", "--status", "accepted-risk", "--reason", "r", "--days", days, "--json"], "");
        assert_eq!(output.code, 2, "{days}");
    }
    assert!(engine.triage_puts().is_empty());
    let edge = runner.run(&["triage", "abababab", "--status", "accepted-risk", "--reason", "r", "--days", "90", "--json"], "");
    assert_eq!(edge.code, 0, "{}", edge.stderr);
}

#[test]
fn the_days_limit_is_the_contracts() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../packages/contracts/src/elise/constants.ts");
    let contract = std::fs::read_to_string(path).unwrap();

    assert!(contract.contains("ACCEPTED_RISK_MAX_DAYS = 90;"), "update MAX_DAYS in cli/src/triage.rs");
}

#[test]
fn an_accepted_risk_without_a_reason_exits_2_and_sends_nothing() {
    let (engine, runner) = seeded("start");

    let output = runner.run(&["triage", "abababab", "--status", "accepted-risk", "--days", "7", "--json"], "");

    assert_eq!(output.code, 2);
    assert_eq!(json_of(&output)["error"]["code"], "needs_reason");
    assert!(engine.triage_puts().is_empty() && engine.reason_checks().is_empty());
}

#[test]
fn a_false_positive_elise_wants_a_note_for_asks_for_a_reason() {
    let (engine, runner) = seeded("start");
    engine.require_triage_note();

    let without = runner.run(&["triage", "abababab", "--status", "false-positive", "--json"], "");

    assert_eq!((without.code, json_of(&without)["error"]["code"].clone()), (2, json!("needs_reason")), "{}", without.stderr);
    assert!(without.stderr.contains("--reason"), "{}", without.stderr);
    assert!(engine.triage_puts().is_empty());
    let with = runner.run(&["triage", "abababab", "--status", "false-positive", "--reason", "the gateway drops it", "--json"], "");
    assert_eq!(with.code, 0, "{}", with.stderr);
    assert_eq!(engine.triage_puts()[0]["note"], "the gateway drops it");
}

#[test]
fn a_finding_listed_unproven_is_left_to_elise_to_accept_or_refuse() {
    let (engine, runner) = seeded("start");
    let mut unproven = finding_json(SCAN, "acme/widgets", None, "needs_validation", "Header may be trusted");
    unproven["fingerprint"] = json!("cd".repeat(32));
    engine.add_finding(unproven);

    let output = runner.run(&["triage", "cdcdcdcd", "--status", "false-positive", "--json"], "");

    assert_eq!(output.code, 0, "{}", output.stderr);
    assert_eq!(engine.triage_puts().len(), 1);
}

#[test]
fn the_note_code_is_the_contracts() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../packages/contracts/src/elise/constants.ts");
    let contract = std::fs::read_to_string(path).unwrap();

    assert!(contract.contains("FINDING_NEEDS_NOTE_CODE = \"FINDING_NEEDS_NOTE\";"), "update NEEDS_NOTE_CODE in core/src/engine_client.rs");
}

#[test]
fn a_weak_reason_shows_the_warning_and_is_saved_over_it() {
    let (engine, runner) = seeded("start");
    engine.flag_weak_reasons();

    let text = runner.run(&["triage", "abababab", "--status", "accepted-risk", "--reason", "ok", "--days", "7"], "");

    assert_eq!(text.code, 0, "{}", text.stderr);
    assert!(text.stderr.contains("may be too thin"), "{}", text.stderr);
    let sent = &engine.triage_puts()[0];
    assert_eq!(sent["signalId"], "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d");
    let again = runner.run(&["triage", "abababab", "--status", "accepted-risk", "--reason", "ok", "--days", "7", "--json"], "");
    assert_eq!(json_of(&again)["warning"]["code"], "weak_reason");
}

#[test]
fn a_role_that_may_not_accept_a_risk_is_refused_with_the_engines_message() {
    let (engine, runner) = seeded("start");
    engine.refuse_triage(403, "Your role cannot accept a risk");

    let output = runner.run(&["triage", "abababab", "--status", "fixed", "--json"], "");

    assert_eq!(output.code, 1);
    let shown = json_of(&output);
    assert_eq!(shown["error"]["code"], "refused");
    assert_eq!(shown["error"]["message"], "Your role cannot accept a risk");
}

#[test]
fn read_scope_exits_2_and_names_the_scope() {
    let (engine, runner) = seeded("read");

    let output = runner.run(&["triage", "abababab", "--status", "fixed", "--json"], "");

    assert_eq!(output.code, 2);
    assert_eq!(json_of(&output)["error"]["code"], "needs_scope");
    assert!(output.stderr.contains("scope start"));
    assert!(engine.triage_puts().is_empty());
}

#[test]
fn an_unknown_finding_and_a_bad_status_are_refused() {
    let (_engine, runner) = seeded("start");

    let missing = runner.run(&["triage", "cdcdcdcd", "--status", "fixed", "--json"], "");
    let short = runner.run(&["triage", "abab", "--status", "fixed", "--json"], "");
    let bad = runner.run(&["triage", "abababab", "--status", "open", "--json"], "");
    let none = runner.run(&["triage", "abababab", "--json"], "");

    assert_eq!((missing.code, json_of(&missing)["error"]["code"].clone()), (1, json!("finding_not_found")));
    assert_eq!(short.code, 2);
    assert_eq!(bad.code, 2);
    assert_eq!(none.code, 2);
}

fn add_second(engine: &Engine, repo: &str) -> String {
    let fingerprint = "cd".repeat(32);
    let mut finding = finding_json(SCAN, repo, Some("high"), "confirmed", "SQL built in the same place");
    finding["fingerprint"] = json!(fingerprint);
    engine.add_finding(finding);
    fingerprint
}

#[test]
fn a_duplicate_names_the_finding_it_keeps_by_prefix() {
    let (engine, runner) = seeded("start");
    let kept = add_second(&engine, "acme/widgets");

    let output = runner.run(&["triage", "abababab", "--status", "duplicate", "--of", "CDCDCDCD", "--reason", "same query", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let sent = &engine.triage_puts()[0];
    assert_eq!((sent["fingerprint"].clone(), sent["duplicateOf"].clone()), (json!(FINGERPRINT), json!(kept)));
    assert_eq!((sent["status"].clone(), sent["note"].clone()), (json!("duplicate"), json!("same query")));
    let shown = json_of(&output);
    assert_eq!(shown["triage"]["status"], "duplicate");
    assert_eq!(shown["duplicateOf"], json!({ "repo": "acme/widgets", "fingerprint": kept, "title": "SQL built in the same place" }));
}

#[test]
fn of_goes_with_duplicate_and_with_nothing_else() {
    let (engine, runner) = seeded("start");
    add_second(&engine, "acme/widgets");

    let without = runner.run(&["triage", "abababab", "--status", "duplicate", "--json"], "");
    let other = runner.run(&["triage", "abababab", "--status", "fixed", "--of", "cdcdcdcd", "--json"], "");

    assert_eq!((without.code, json_of(&without)["error"]["code"].clone()), (2, json!("needs_of")));
    assert_eq!((other.code, json_of(&other)["error"]["code"].clone()), (2, json!("of_not_allowed")));
    assert!(engine.triage_puts().is_empty());
}

#[test]
fn a_duplicate_of_a_finding_in_another_repo_is_refused() {
    let (engine, runner) = seeded("start");
    engine.add_repo(repo_json("a2222222-2222-4222-8222-222222222222", "github", None, "acme/gadgets"));
    add_second(&engine, "acme/gadgets");

    let output = runner.run(&["triage", "abababab", "--status", "duplicate", "--of", "cdcdcdcd", "--json"], "");

    assert_eq!((output.code, json_of(&output)["error"]["code"].clone()), (1, json!("finding_not_found")), "{}", output.stderr);
    assert!(output.stderr.contains("same repo"), "{}", output.stderr);
    assert!(engine.triage_puts().is_empty());
}

#[test]
fn a_refused_duplicate_shows_elises_message() {
    let (engine, runner) = seeded("start");
    add_second(&engine, "acme/widgets");
    for (status, message) in [
        (400, "That Finding is itself a duplicate; point to the Finding it keeps"),
        (403, "This CLI access may not record decisions. Record it in the dashboard."),
    ] {
        engine.refuse_triage(status, message);

        let output = runner.run(&["triage", "abababab", "--status", "duplicate", "--of", "cdcdcdcd", "--json"], "");

        assert_eq!(output.code, 1, "{}", output.stderr);
        assert_eq!(json_of(&output)["error"]["message"], message);
    }
}

#[test]
fn a_fingerprint_in_two_repos_asks_for_the_repo() {
    let (engine, runner) = seeded("start");
    engine.add_repo(repo_json("a2222222-2222-4222-8222-222222222222", "github", None, "acme/gadgets"));
    engine.add_finding(finding_json(SCAN, "acme/gadgets", Some("low"), "confirmed", "Same problem"));

    let both = runner.run(&["triage", "abababab", "--status", "fixed", "--json"], "");
    let one = runner.run(&["triage", "abababab", "--repo", "acme/gadgets", "--status", "fixed", "--json"], "");

    assert_eq!((both.code, json_of(&both)["error"]["code"].clone()), (2, json!("ambiguous_finding")));
    assert_eq!(one.code, 0, "{}", one.stderr);
    assert_eq!(engine.triage_puts()[0]["repo"], "https://github.com/acme/gadgets");
}
