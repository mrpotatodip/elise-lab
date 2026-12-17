mod support;

use serde_json::{json, Value};
use support::{branch_json, repo_json, Engine, Output, Runner};

const WIDGETS: &str = "a1111111-1111-4111-8111-111111111111";

fn runner() -> (Engine, Runner) {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.set_branches(WIDGETS, vec![branch_json("main", true, None, None)]);
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access("read")));
    (engine, runner)
}

fn json_of(output: &Output) -> Value {
    serde_json::from_str(&output.stdout).unwrap_or_else(|why| panic!("{why}: {}{}", output.stdout, output.stderr))
}

#[test]
fn a_misspelled_flag_or_value_names_the_fix_and_hands_over_a_command_line_that_runs() {
    let (_engine, runner) = runner();
    let cases = [
        (vec!["findings", "--sevrity", "high", "--json"], "Did you mean `--severity`?", "elise findings --severity high --json"),
        (vec!["findings", "--sevrity=high", "--json"], "Did you mean `--severity`?", "elise findings --severity=high --json"),
        (vec!["findings", "--severity", "hihg", "--json"], "Did you mean `high`?", "elise findings --severity high --json"),
        (vec!["findings", "--severity=hihg", "--json"], "Did you mean `high`?", "elise findings --severity=high --json"),
    ];
    for (args, hint, retry) in cases {
        let output = runner.run(&args, "");
        let shown = json_of(&output);

        assert_eq!(output.code, 2, "{args:?}: {}", output.stdout);
        assert!(shown["error"]["message"].as_str().unwrap().contains(hint), "{args:?}: {shown}");
        assert!(output.stderr.contains(hint), "{args:?}: {}", output.stderr);
        assert_eq!(shown["error"]["next"], "elise findings --help", "{args:?}");
        assert_eq!(shown["error"]["retry"], retry, "{args:?}");

        let rerun: Vec<&str> = retry.split(' ').skip(1).collect();
        let ran = runner.run(&rerun, "");
        assert_eq!(ran.code, 0, "{retry}: {}{}", ran.stdout, ran.stderr);
    }
}

#[test]
fn a_usage_error_next_names_the_help_of_the_command_that_failed() {
    let (_engine, runner) = runner();
    let cases = [
        (vec!["status", "--yes", "--json"], "elise status --help"),
        (vec!["scan", "show", "--bogus-flag-here", "--json"], "elise scan show --help"),
        (vec!["scan-show", "--bogus-flag-here", "--json"], "elise scan show --help"),
        (vec!["nosuchcommandatall", "--json"], "elise --help"),
        (vec!["--json"], "elise --help"),
    ];
    for (args, next) in cases {
        let output = runner.run(&args, "");

        assert_eq!(output.code, 2, "{args:?}: {}", output.stdout);
        assert_eq!(json_of(&output)["error"]["next"], next, "{args:?}");
    }
}

#[test]
fn there_is_no_retry_for_a_tie_nothing_close_a_refusal_to_prompt_or_another_failure() {
    let (_engine, runner) = runner();
    let cases = [
        (vec!["findings", "--stat", "x", "--json"], 2),
        (vec!["findings", "--zzzzzzzz", "--json"], 2),
        (vec!["findings", "--severity", "zzzzzzzz", "--json"], 2),
        (vec!["scan", "acme/widgets", "--json"], 2),
        (vec!["scan", "show", "00000000-nope", "--json"], 1),
    ];
    for (args, exit) in cases {
        let output = runner.run(&args, "");
        let shown = json_of(&output);

        assert_eq!(output.code, exit, "{args:?}: {}{}", output.stdout, output.stderr);
        assert_eq!(shown["error"].get("retry"), None, "{args:?}: {shown}");
    }
}

#[test]
fn every_command_json_shape_mentions_retry() {
    let (_engine, runner) = runner();

    let listed = json_of(&runner.run(&["commands", "--json"], ""));

    for command in listed["commands"].as_array().unwrap() {
        assert!(command["json"].as_str().unwrap().contains("retry"), "{}", json!(command["name"]));
    }
}
