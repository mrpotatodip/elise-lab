use crate::support;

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
        (vec!["projects", "--json"], "elise --help"),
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
fn a_correction_never_adds_a_flag_that_confirms_spends_or_starts() {
    let (_engine, runner) = runner();
    let cases = [
        (vec!["scan", "acme/widgets", "--yez", "--json"], "Did you mean `--yes`?"),
        (vec!["scan", "acme/widgets", "--ru", "--json"], "Did you mean `--run`?"),
        (vec!["scan", "acme/widgets", "--wiat", "--json"], "Did you mean `--wait`?"),
        (vec!["pair", "CODE", "--yez", "--json"], "Did you mean `--yes`?"),
    ];
    for (args, hint) in cases {
        let output = runner.run(&args, "");
        let shown = json_of(&output);

        assert_eq!(output.code, 2, "{args:?}: {}", output.stdout);
        assert!(shown["error"]["message"].as_str().unwrap().contains(hint), "{args:?}: {shown}");
        assert_eq!(shown["error"].get("retry"), None, "{args:?}: {shown}");
    }
}

#[test]
fn an_unknown_command_with_one_close_command_gets_a_retry() {
    let (_engine, runner) = runner();
    let cases = [
        (vec!["stauts", "--json"], Some("elise status --json")),
        (vec!["findigs", "--summary", "--json"], Some("elise findings --summary --json")),
        (vec!["repoz", "--json"], None),
        (vec!["nosuchcommandatall", "--json"], None),
    ];
    for (args, retry) in cases {
        let shown = json_of(&runner.run(&args, ""));

        assert_eq!(shown["error"].get("retry"), retry.map(|line| json!(line)).as_ref(), "{args:?}: {shown}");
    }
}

#[test]
fn a_misspelled_value_of_any_flag_with_a_fixed_set_gets_the_same_fix() {
    let (_engine, runner) = runner();
    let cases = [
        (vec!["triage", "abcdef12", "--status", "fixd", "--json"], "Did you mean `fixed`?", "elise triage abcdef12 --status fixed --json"),
        (
            vec!["triage", "abcdef12", "--status=false_positive", "--json"],
            "Did you mean `false-positive`?",
            "elise triage abcdef12 --status=false-positive --json",
        ),
        (
            vec!["scan", "acme/widgets", "--fail-on", "hihg", "--json"],
            "Did you mean `high`?",
            "elise scan acme/widgets --fail-on high --json",
        ),
    ];
    for (args, hint, retry) in cases {
        let output = runner.run(&args, "");
        let shown = json_of(&output);

        assert_eq!(output.code, 2, "{args:?}: {}", output.stdout);
        assert!(shown["error"]["message"].as_str().unwrap().contains(hint), "{args:?}: {shown}");
        assert_eq!(shown["error"]["retry"], retry, "{args:?}");
    }
}

#[test]
fn only_a_command_that_prints_json_says_it_holds_a_retry() {
    let (_engine, runner) = runner();

    let listed = json_of(&runner.run(&["commands", "--json"], ""));

    for command in listed["commands"].as_array().unwrap() {
        let shape = command["json"].as_str().unwrap();
        assert_eq!(shape.contains("retry"), !shape.starts_with("none"), "{}", json!(command["name"]));
    }
}
