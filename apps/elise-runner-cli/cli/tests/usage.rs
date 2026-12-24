use crate::support;

use serde_json::{json, Value};
use support::usage_stub::{usage_json, REJECTED_KEY_PREFIX};
use support::{Engine, Output, Runner, USER_CODE};

const KEY: &str = "sk-ant-api03-SECRETSECRETSECRET-wxyz";
const OTHER_KEY: &str = "sk-ant-api03-OTHEROTHEROTHEROTHER-1234";

fn seeded(scope: &str) -> (Engine, Runner) {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access(scope)));
    (engine, runner)
}

fn json_of(output: &Output) -> Value {
    serde_json::from_str(&output.stdout).unwrap_or_else(|why| panic!("{why}: {}{}", output.stdout, output.stderr))
}

fn failure(output: &Output, exit: i32, code: &str) -> Value {
    assert_eq!(output.code, exit, "{}{}", output.stdout, output.stderr);
    let shown = json_of(output);
    assert_eq!(shown["error"]["code"], code, "{shown}");
    shown
}

fn assert_key_is_nowhere(runner: &Runner, output: &Output, key: &str) {
    assert!(!output.stdout.contains(key), "the key is in the output: {}", output.stdout);
    assert!(!output.stderr.contains(key), "the key is in the error output: {}", output.stderr);
    for file in runner.home_files() {
        let kept = std::fs::read(&file).unwrap_or_default();
        assert!(!String::from_utf8_lossy(&kept).contains(key), "the key was written to {}", file.display());
    }
}

fn run_key(runner: &Runner, args: &[&str], stdin: &str) -> Output {
    let output = runner.run(args, stdin);
    assert_key_is_nowhere(runner, &output, KEY);
    output
}

#[test]
fn usage_json_carries_the_numbers_of_the_dashboard() {
    let (engine, runner) = seeded("read");
    engine.set_usage(usage_json(50.0, 12.3, 4.0, 200.0));

    let output = runner.run(&["usage", "--json"], "");

    assert_eq!(output.code, 0, "{}", output.stderr);
    let shown = json_of(&output);
    assert_eq!(shown["usage"], usage_json(50.0, 12.3, 4.0, 200.0));
}

#[test]
fn usage_prints_budget_spend_held_and_remaining() {
    let (_engine, runner) = seeded("read");

    let output = runner.run(&["usage"], "");

    assert_eq!(output.code, 0, "{}", output.stderr);
    for wanted in ["$50.00", "$12.30", "$4.00", "$33.70"] {
        assert!(output.stdout.contains(wanted), "{wanted}: {}", output.stdout);
    }
}

#[test]
fn the_budget_is_set_and_the_old_one_is_reported() {
    let (engine, runner) = seeded("admin");

    let output = runner.run(&["usage", "budget", "set", "100", "--json"], "");

    assert_eq!(output.code, 0, "{}", output.stderr);
    let shown = json_of(&output);
    assert_eq!((shown["usage"]["budgetUsd"].clone(), shown["previousBudgetUsd"].clone()), (json!(100.0), json!(50.0)));
    assert_eq!(engine.budget_patches(), vec![json!({ "monthlyBudgetUsd": 100.0 })]);
}

#[test]
fn default_sends_a_null_budget() {
    let (engine, runner) = seeded("admin");

    let output = runner.run(&["usage", "budget", "set", "default"], "");

    assert_eq!(output.code, 0, "{}", output.stderr);
    assert_eq!(engine.budget_patches(), vec![json!({ "monthlyBudgetUsd": null })]);
}

#[test]
fn a_budget_out_of_range_names_the_range_and_changes_nothing() {
    let (engine, runner) = seeded("admin");
    engine.set_usage(usage_json(50.0, 12.3, 4.0, 200.0));

    for amount in ["16.29", "200.01", "0"] {
        let output = runner.run(&["usage", "budget", "set", amount, "--json"], "");

        let shown = failure(&output, 2, "budget_out_of_range");
        let message = shown["error"]["message"].as_str().unwrap();
        assert!(message.contains("$16.30") && message.contains("$200.00"), "{amount}: {message}");
    }
    assert_eq!(engine.budget_patches(), Vec::<Value>::new());
}

#[test]
fn an_engine_refusal_of_the_budget_is_shown_as_it_is() {
    let (engine, runner) = seeded("admin");
    let mut usage = usage_json(50.0, 12.3, 4.0, 200.0);
    usage["allowanceUsd"] = json!(null);
    engine.set_usage(usage);

    let output = runner.run(&["usage", "budget", "set", "300", "--json"], "");

    let shown = failure(&output, 1, "refused");
    assert!(shown["error"]["message"].as_str().unwrap().contains("must be at most"), "{shown}");
}

#[test]
fn a_budget_that_is_not_dollars_is_a_usage_error() {
    let (_engine, runner) = seeded("admin");

    for amount in ["-5", "1.234", "ten"] {
        let output = runner.run(&["usage", "budget", "set", amount, "--json"], "");

        failure(&output, 2, "usage");
    }
    failure(&runner.run(&["usage", "budget", "set", "--json"], ""), 2, "usage");
}

#[test]
fn set_and_remove_need_scope_admin_and_reach_nothing_without_it() {
    for scope in ["read", "start"] {
        let (engine, runner) = seeded(scope);
        for args in [&["usage", "budget", "set", "100", "--json"][..], &["key", "set", "--json"], &["key", "remove", "--yes", "--json"]] {
            let output = runner.run(args, KEY);

            let shown = failure(&output, 2, "needs_scope");
            assert!(shown["error"]["message"].as_str().unwrap().contains("admin"), "{scope} {args:?}: {shown}");
            assert_key_is_nowhere(&runner, &output, KEY);
        }
        assert_eq!((engine.budget_patches(), engine.key_puts(), engine.key_removals()), (vec![], vec![], 0), "{scope}");
    }
}

#[test]
fn a_login_that_holds_start_is_refused_before_any_request() {
    let engine = Engine::start();
    let runner = Runner::new(&engine);
    let login = runner.start(&["login", "--no-browser"]);
    login.wait_for_output(USER_CODE);
    engine.approve_login_with(false, Some("start"));
    assert_eq!(login.finish().code, 0);
    let asked = engine.access_requests().len();

    let output = runner.run(&["usage", "budget", "set", "100", "--json"], "");

    let shown = failure(&output, 2, "needs_scope");
    assert!(shown["error"]["message"].as_str().unwrap().contains("holds scope start"), "{shown}");
    assert_eq!(engine.access_requests().len(), asked);
}

#[test]
fn key_status_needs_scope_admin_like_the_engine_route() {
    for scope in ["read", "start"] {
        let (_engine, runner) = seeded(scope);

        let output = runner.run(&["key", "status", "--json"], "");

        let shown = failure(&output, 2, "needs_scope");
        assert!(shown["error"]["message"].as_str().unwrap().contains("admin"), "{scope}: {shown}");
    }
}

#[test]
fn key_status_shows_the_source_and_only_the_last_four() {
    let (engine, runner) = seeded("admin");
    engine.set_key_state(json!({ "source": "account", "lastFour": "wxyz", "updatedAt": "2026-11-27T08:00:00.000Z" }));

    let text = runner.run(&["key", "status"], "");
    let shown = runner.run(&["key", "status", "--json"], "");

    assert_eq!(text.code, 0, "{}", text.stderr);
    assert!(text.stdout.contains("wxyz") && text.stdout.contains("2026-11-27"), "{}", text.stdout);
    assert_eq!(json_of(&shown)["key"], json!({ "source": "account", "lastFour": "wxyz", "updatedAt": "2026-11-27T08:00:00.000Z" }));
    assert_eq!(json_of(&runner.run(&["key", "status", "--json"], ""))["key"]["source"], "account");
}

#[test]
fn the_key_is_read_from_standard_input_and_printed_back_as_its_last_four() {
    let (engine, runner) = seeded("admin");

    let output = run_key(&runner, &["key", "set", "--json"], &format!("{KEY}\n"));

    assert_eq!(output.code, 0, "{}", output.stderr);
    let shown = json_of(&output);
    assert_eq!(
        (shown["key"]["source"].clone(), shown["key"]["lastFour"].clone(), shown["saved"].clone()),
        (json!("account"), json!("wxyz"), json!(true))
    );
    assert_eq!(engine.key_puts(), vec![json!({ "apiKey": KEY })]);
    let text = run_key(&runner, &["key", "set"], KEY);
    assert!(text.stdout.contains("wxyz"), "{}", text.stdout);
}

#[test]
fn the_key_variable_is_read_before_standard_input() {
    let (engine, mut runner) = seeded("admin");
    runner.env.push(("ELISE_ANTHROPIC_KEY", KEY.to_string()));

    let output = run_key(&runner, &["key", "set", "--json"], OTHER_KEY);

    assert_eq!(output.code, 0, "{}", output.stderr);
    assert_eq!(engine.key_puts(), vec![json!({ "apiKey": KEY })]);
    assert_key_is_nowhere(&runner, &output, OTHER_KEY);
}

#[test]
fn a_key_given_as_an_argument_is_refused_and_never_echoed() {
    let (engine, runner) = seeded("admin");
    let flagged = format!("--api-key={KEY}");

    for args in
        [vec!["key", "set", KEY, "--json"], vec!["key", "set", flagged.as_str(), "--json"], vec!["key", "set", "--api-key", KEY, "--json"]]
    {
        let output = run_key(&runner, &args, "");

        failure(&output, 2, "usage");
    }
    assert_eq!(engine.key_puts(), Vec::<Value>::new());
}

#[test]
fn no_key_on_standard_input_or_in_the_variable_is_refused() {
    let (engine, runner) = seeded("admin");

    let output = runner.run(&["key", "set", "--json"], "\n");

    failure(&output, 2, "needs_key");
    assert_eq!(engine.key_puts(), Vec::<Value>::new());
}

#[test]
fn a_key_of_the_wrong_shape_is_refused_before_it_is_sent_and_not_echoed() {
    let (engine, runner) = seeded("admin");
    let wrong = "not-an-anthropic-key-0123456789";

    let output = runner.run(&["key", "set", "--json"], wrong);

    failure(&output, 2, "bad_key");
    assert_key_is_nowhere(&runner, &output, wrong);
    assert_eq!(engine.key_puts(), Vec::<Value>::new());
}

#[test]
fn a_key_the_engine_refuses_is_reported_without_the_key() {
    let (_engine, runner) = seeded("admin");
    let rejected = format!("{REJECTED_KEY_PREFIX}-0123456789abcdef");

    let output = runner.run(&["key", "set", "--json"], &rejected);

    let shown = failure(&output, 1, "refused");
    assert!(shown["error"]["message"].as_str().unwrap().contains("Anthropic rejected the key"), "{shown}");
    assert_key_is_nowhere(&runner, &output, &rejected);
}

#[test]
fn removing_the_key_needs_yes_when_nothing_can_be_asked() {
    let (engine, runner) = seeded("admin");

    let asked = runner.run(&["key", "remove", "--json"], "");
    let removed = runner.run(&["key", "remove", "--yes", "--json"], "");

    failure(&asked, 2, "needs_yes");
    assert_eq!(engine.key_removals(), 1);
    let shown = json_of(&removed);
    assert_eq!((shown["removed"].clone(), shown["key"]["source"].clone()), (json!(true), json!("platform")));
}

#[test]
fn a_key_that_leaks_into_the_output_fails_the_check() {
    let (_engine, runner) = seeded("admin");
    let leaked = Output { code: 0, stdout: format!("saved {KEY}"), stderr: String::new() };

    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| assert_key_is_nowhere(&runner, &leaked, KEY)));

    assert!(outcome.is_err(), "the guard let a leaked key through");
}
