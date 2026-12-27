use crate::support;

use serde_json::{json, Value};
use support::{repo_json, scan_json, Engine, Runner, RUNNER_ID};

const WIDGETS: &str = "a1111111-1111-4111-8111-111111111111";
const FAILED: &str = "0bbbbbbbb-failed";

fn seeded() -> (Engine, Runner) {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_runner(RUNNER_ID, "build-box", "connected");
    engine.add_scan(scan_json(FAILED, WIDGETS, "acme/widgets", "failed"));
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access("start")));
    (engine, runner)
}

fn hint_of(engine: &Engine, route: &str) -> Value {
    let sent = engine.start_hints();
    let (_, header) = sent.iter().find(|(path, _)| path == route).unwrap_or_else(|| panic!("no POST {route} in {sent:?}"));
    serde_json::from_str(header.as_deref().unwrap_or_else(|| panic!("no hint sent to {route}"))).unwrap()
}

#[test]
fn a_start_sends_the_version_and_whether_a_terminal_and_json_were_used_and_nothing_else() {
    let (engine, mut runner) = seeded();
    runner.env.push(("ELISE_TEST_TERMINAL", "1".to_string()));

    let output = runner.run(&["scan", "acme/widgets", "--yes", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    assert_eq!(
        hint_of(&engine, "/scans"),
        json!({ "cliVersion": env!("CARGO_PKG_VERSION"), "terminal": true, "json": true, "agent": "unknown" })
    );
}

#[test]
fn a_start_without_a_terminal_or_json_says_so() {
    let (engine, runner) = seeded();

    let output = runner.run(&["scan", "acme/widgets", "--yes"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let hint = hint_of(&engine, "/scans");
    assert_eq!((hint["terminal"].clone(), hint["json"].clone()), (json!(false), json!(false)));
}

#[test]
fn a_fix_check_sends_the_hint() {
    let (engine, runner) = seeded();

    let output = runner.run(&["scan", "acme/widgets", "--fix-check", "0bbbbbbbb", "--runner", RUNNER_ID, "--yes", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    assert_eq!(hint_of(&engine, "/scans")["json"], json!(true));
}

#[test]
fn a_resume_sends_the_hint() {
    let (engine, runner) = seeded();

    let output = runner.run(&["resume", "0bbbbbbbb", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    assert_eq!(hint_of(&engine, &format!("/scans/{FAILED}/resume"))["agent"], json!("unknown"));
}

#[test]
fn a_known_agent_variable_names_the_agent_and_its_value_is_never_sent() {
    let (engine, mut runner) = seeded();
    runner.env.push(("CLAUDECODE", "secret-value-1".to_string()));

    let output = runner.run(&["scan", "acme/widgets", "--yes", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let sent = format!("{:?}", engine.start_hints());
    assert!(sent.contains("claude-code") && !sent.contains("secret-value-1"), "{sent}");
}

#[test]
fn an_empty_agent_variable_does_not_count() {
    let (engine, mut runner) = seeded();
    runner.env.push(("GEMINI_CLI", String::new()));

    runner.run(&["scan", "acme/widgets", "--yes", "--json"], "");

    assert_eq!(hint_of(&engine, "/scans")["agent"], json!("unknown"));
}
