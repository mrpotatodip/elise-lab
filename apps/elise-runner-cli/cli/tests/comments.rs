use crate::support;

use serde_json::{json, Value};
use support::comments::{comment, decision, signal, ME, SOMEONE_ELSE};
use support::{finding_json, repo_json, scan_json, Engine, Output, Runner};

const WIDGETS: &str = "a1111111-1111-4111-8111-111111111111";
const SCAN: &str = "000000001-aaaa";
const PRINT: &str = "ab";
const OTHER_PRINT: &str = "cd";
const MINE: &str = "c1111111-1111-4111-8111-111111111111";
const GONE: &str = "c3333333-3333-4333-8333-333333333333";
const THEIRS: &str = "c2222222-2222-4222-8222-222222222222";
const SIGNAL: &str = "5a111111-1111-4111-8111-111111111111";

fn fingerprint() -> String {
    PRINT.repeat(32)
}

fn other_fingerprint() -> String {
    OTHER_PRINT.repeat(32)
}

fn seeded(scope: &str) -> (Engine, Runner) {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_scan(scan_json(SCAN, WIDGETS, "acme/widgets", "succeeded"));
    engine.add_finding(finding_json(SCAN, "acme/widgets", Some("high"), "confirmed", "SQL built from input"));
    let mut second = finding_json(SCAN, "acme/widgets", Some("low"), "confirmed", "Weak token");
    second["fingerprint"] = json!(other_fingerprint());
    engine.add_finding(second);
    engine.add_thread_event(&fingerprint(), decision("d1111111-1111-4111-8111-111111111111", "accepted_risk", "Behind the VPN"));
    engine.add_thread_event(&fingerprint(), comment(THEIRS, SOMEONE_ELSE, "Mia", Some("Looks real to me")));
    engine.add_thread_event(&fingerprint(), comment(MINE, ME, "Dev", Some("I will check")));
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access(scope)));
    (engine, runner)
}

fn asking(runner: &mut Runner) {
    runner.env.push(("ELISE_TEST_TERMINAL", "1".to_string()));
}

fn json_of(output: &Output) -> Value {
    serde_json::from_str(&output.stdout).unwrap_or_else(|why| panic!("{why}: {}{}", output.stdout, output.stderr))
}

fn error_code(output: &Output) -> Value {
    json_of(output)["error"]["code"].clone()
}

#[test]
fn comments_lists_the_thread_oldest_first_with_decisions_and_ids() {
    let (_engine, runner) = seeded("start");

    let output = runner.run(&["comments", "abababab"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    for wanted in
        ["SQL built from input", "accepted risk", "Behind the VPN", "Mia", THEIRS, "Looks real to me", "Dev", MINE, "I will check"]
    {
        assert!(output.stdout.contains(wanted), "{wanted}\n{}", output.stdout);
    }
    assert!(output.stdout.find("Behind the VPN") < output.stdout.find("Looks real to me"));
}

#[test]
fn comments_json_carries_the_finding_and_every_event() {
    let (_engine, runner) = seeded("start");

    let output = runner.run(&["comments", &fingerprint(), "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let shown = json_of(&output);
    assert_eq!(shown["finding"], json!({ "repo": "acme/widgets", "fingerprint": fingerprint(), "title": "SQL built from input" }));
    let kinds: Vec<&str> = shown["events"].as_array().unwrap().iter().map(|event| event["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["decision", "comment", "comment"]);
    assert_eq!(shown["events"][2]["id"], MINE);
    assert_eq!(shown["events"][2]["body"], "I will check");
}

#[test]
fn a_deleted_comment_shows_no_body() {
    let (engine, runner) = seeded("start");
    engine.add_thread_event(&other_fingerprint(), comment(GONE, ME, "Dev", Some("secret plan")));
    assert_eq!(runner.run(&["comment", "delete", GONE, "--yes"], "").code, 0);

    let output = runner.run(&["comments", &other_fingerprint()], "");

    assert!(output.stdout.contains("[deleted]") && !output.stdout.contains("secret plan"), "{}", output.stdout);
}

#[test]
fn a_finding_that_is_not_there_or_not_clear_is_named() {
    let (_engine, runner) = seeded("start");

    let missing = runner.run(&["comments", "eeeeeeee", "--json"], "");
    let not_hex = runner.run(&["comments", "not-a-finding", "--json"], "");

    assert_eq!((missing.code, error_code(&missing)), (1, json!("finding_not_found")));
    assert_eq!((not_hex.code, error_code(&not_hex)), (2, json!("bad_finding")));
}

#[test]
fn a_prefix_two_findings_share_lists_them_and_exits_2() {
    let (engine, runner) = seeded("start");
    let mut third = finding_json(SCAN, "acme/widgets", Some("low"), "confirmed", "Open redirect");
    third["fingerprint"] = json!(format!("abababab{}", "0".repeat(56)));
    engine.add_finding(third);

    let output = runner.run(&["comments", "abababab", "--json"], "");

    assert_eq!((output.code, error_code(&output)), (2, json!("ambiguous_finding")));
    assert_eq!(json_of(&output)["matches"].as_array().unwrap().len(), 2);
}

#[test]
fn comment_adds_the_message_to_the_finding() {
    let (engine, runner) = seeded("start");

    let output = runner.run(&["comment", "abababab", "--message", "Fixed in the next release", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let shown = json_of(&output);
    assert_eq!(
        (shown["comment"]["body"].clone(), shown["finding"]["fingerprint"].clone()),
        (json!("Fixed in the next release"), json!(fingerprint()))
    );
    assert_eq!(engine.note_writes().len(), 1);
    let thread = runner.run(&["comments", &fingerprint()], "");
    assert!(thread.stdout.contains("Fixed in the next release"), "{}", thread.stdout);
}

#[test]
fn comment_needs_a_message() {
    let (engine, runner) = seeded("start");

    let output = runner.run(&["comment", "abababab", "--json"], "");

    assert_eq!((output.code, error_code(&output)), (2, json!("usage")));
    assert!(engine.note_writes().is_empty());
}

#[test]
fn comment_with_read_access_exits_2_and_names_the_scope() {
    let (engine, runner) = seeded("read");

    let output = runner.run(&["comment", "abababab", "--message", "hello", "--json"], "");

    assert_eq!((output.code, error_code(&output)), (2, json!("needs_scope")));
    assert!(json_of(&output)["error"]["message"].as_str().unwrap().contains("scope start"));
    assert!(engine.note_writes().is_empty());
}

#[test]
fn reading_comments_and_signals_needs_scope_start_like_the_engine_route() {
    let (engine, runner) = seeded("read");

    for args in [&["comments", "abababab", "--json"][..], &["signals", "--repo", "acme/widgets", "--json"]] {
        let output = runner.run(args, "");

        assert_eq!((output.code, error_code(&output)), (2, json!("needs_scope")), "{args:?}");
        assert!(json_of(&output)["error"]["message"].as_str().unwrap().contains("scope start"), "{args:?}");
    }
    assert!(engine.note_writes().is_empty());
}

#[test]
fn an_author_edits_their_own_comment() {
    let (_engine, runner) = seeded("start");

    let output = runner.run(&["comment", "edit", MINE, "--message", "Checked: real", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    assert_eq!(json_of(&output)["comment"]["body"], "Checked: real");
    assert!(json_of(&output)["comment"]["editedAt"].is_string());
}

#[test]
fn editing_or_deleting_a_comment_of_someone_else_is_refused_with_the_engines_reason() {
    let (engine, mut runner) = seeded("start");
    asking(&mut runner);

    let edited = runner.run(&["comment", "edit", THEIRS, "--message", "mine now", "--json"], "");
    let deleted = runner.run(&["comment", "delete", THEIRS, "--yes", "--json"], "");

    assert_eq!((edited.code, error_code(&edited)), (1, json!("refused")));
    assert!(json_of(&edited)["error"]["message"].as_str().unwrap().contains("Only the author"));
    assert_eq!((deleted.code, error_code(&deleted)), (1, json!("refused")));
    assert!(json_of(&deleted)["error"]["message"].as_str().unwrap().contains("author"));
    assert!(engine.note_writes().is_empty());
}

#[test]
fn deleting_asks_first_and_needs_yes_without_a_terminal() {
    let (engine, runner) = seeded("start");

    let output = runner.run(&["comment", "delete", MINE, "--json"], "");

    assert_eq!((output.code, error_code(&output)), (2, json!("needs_yes")));
    assert!(engine.note_writes().is_empty());
}

#[test]
fn declining_the_question_deletes_nothing() {
    let (engine, mut runner) = seeded("start");
    asking(&mut runner);

    let output = runner.run(&["comment", "delete", MINE], "n\n");

    assert_eq!(output.code, 1, "{}{}", output.stdout, output.stderr);
    assert!(engine.note_writes().is_empty());
}

#[test]
fn an_author_deletes_their_own_comment() {
    let (_engine, runner) = seeded("start");

    let output = runner.run(&["comment", "delete", MINE, "--yes", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let shown = json_of(&output);
    assert_eq!((shown["deleted"].clone(), shown["comment"]["id"].clone()), (json!(true), json!(MINE)));
}

#[test]
fn a_comment_id_must_look_like_one() {
    let (_engine, runner) = seeded("start");

    let output = runner.run(&["comment", "delete", "latest", "--yes", "--json"], "");

    assert_eq!((output.code, error_code(&output)), (2, json!("bad_comment_id")));
}

#[test]
fn signals_lists_the_hints_of_a_repo_and_dismiss_clears_one() {
    let (engine, runner) = seeded("start");
    engine.add_signal("acme/widgets", signal(SIGNAL, "duplicate", &fingerprint(), Some(&other_fingerprint())));

    let listed = runner.run(&["signals", "--repo", "acme/widgets", "--json"], "");
    let dismissed = runner.run(&["signals", "dismiss", SIGNAL, "--json"], "");
    let after = runner.run(&["signals", "--repo", "acme/widgets", "--json"], "");

    assert_eq!(listed.code, 0, "{}{}", listed.stdout, listed.stderr);
    let first = &json_of(&listed)["signals"][0];
    assert_eq!(
        (first["id"].clone(), first["kind"].clone(), first["fingerprint"].clone(), first["relatedFingerprint"].clone()),
        (json!(SIGNAL), json!("duplicate"), json!(fingerprint()), json!(other_fingerprint()))
    );
    assert_eq!(first["probability"], 0.87);
    assert_eq!(dismissed.code, 0, "{}{}", dismissed.stdout, dismissed.stderr);
    assert_eq!((json_of(&dismissed)["signalId"].clone(), json_of(&dismissed)["dismissed"].clone()), (json!(SIGNAL), json!(true)));
    assert_eq!(json_of(&after)["signals"], json!([]));
}

#[test]
fn signals_text_shows_the_kind_the_findings_and_the_id() {
    let (engine, runner) = seeded("start");
    engine.add_signal("acme/widgets", signal(SIGNAL, "duplicate", &fingerprint(), Some(&other_fingerprint())));

    let output = runner.run(&["signals", "--repo", "acme/widgets"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    for wanted in ["duplicate", "abababab", "cdcdcdcd", "0.87", SIGNAL] {
        assert!(output.stdout.contains(wanted), "{wanted}\n{}", output.stdout);
    }
}

#[test]
fn signals_with_none_says_so_and_a_missing_repo_is_named() {
    let (_engine, runner) = seeded("start");

    let none = runner.run(&["signals", "--repo", "acme/widgets"], "");
    let missing = runner.run(&["signals", "--repo", "acme/nothing", "--json"], "");

    assert!(none.stdout.contains("No Signals"), "{}", none.stdout);
    assert_eq!((missing.code, error_code(&missing)), (1, json!("repo_not_found")));
}

#[test]
fn dismissing_with_read_access_exits_2_and_a_signal_that_is_gone_exits_1() {
    let (_engine, read) = seeded("read");
    let (_other, start) = seeded("start");

    let refused = read.run(&["signals", "dismiss", SIGNAL, "--json"], "");
    let gone = start.run(&["signals", "dismiss", SIGNAL, "--json"], "");

    assert_eq!((refused.code, error_code(&refused)), (2, json!("needs_scope")));
    assert_eq!((gone.code, error_code(&gone)), (1, json!("not_found")));
}

#[test]
fn signals_settings_shows_and_changes_the_switch_with_admin_access() {
    let (engine, runner) = seeded("admin");

    let shown = runner.run(&["signals", "settings", "--json"], "");
    let off = runner.run(&["signals", "settings", "--off", "--json"], "");
    let on = runner.run(&["signals", "settings", "--on"], "");

    assert_eq!((shown.code, json_of(&shown)["enabled"].clone()), (0, json!(true)));
    assert_eq!((off.code, json_of(&off)["enabled"].clone()), (0, json!(false)));
    assert_eq!(on.code, 0, "{}{}", on.stdout, on.stderr);
    assert!(on.stdout.contains("on"), "{}", on.stdout);
    assert!(engine.signals_are_on());
}

#[test]
fn signals_settings_without_admin_exits_2_and_names_the_scope() {
    let (engine, runner) = seeded("start");

    let shown = runner.run(&["signals", "settings", "--json"], "");
    let changed = runner.run(&["signals", "settings", "--off", "--json"], "");

    for output in [&shown, &changed] {
        assert_eq!((output.code, error_code(output)), (2, json!("needs_scope")));
        assert!(json_of(output)["error"]["message"].as_str().unwrap().contains("scope admin"));
    }
    assert!(engine.signals_are_on());
}

#[test]
fn signals_settings_takes_on_or_off_not_both() {
    let (_engine, runner) = seeded("admin");

    let output = runner.run(&["signals", "settings", "--on", "--off", "--json"], "");

    assert_eq!((output.code, error_code(&output)), (2, json!("usage")));
}

#[test]
fn a_comment_over_the_engines_length_limit_is_shown_with_its_message() {
    let (engine, runner) = seeded("start");

    let output = runner.run(&["comment", "abababab", "--message", &"x".repeat(4001), "--json"], "");

    assert_eq!((output.code, error_code(&output)), (1, json!("refused")));
    assert!(json_of(&output)["error"]["message"].as_str().unwrap_or_default().starts_with("body: "));
    assert!(engine.note_writes().is_empty());
}

#[test]
fn signals_that_are_switched_off_list_nothing() {
    let (engine, runner) = seeded("start");
    engine.add_signal("acme/widgets", signal(SIGNAL, "duplicate", &fingerprint(), None));
    engine.turn_signals_off();

    let output = runner.run(&["signals", "--repo", "acme/widgets", "--json"], "");

    assert_eq!(json_of(&output)["signals"], json!([]));
}
