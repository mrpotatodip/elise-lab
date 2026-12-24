use crate::support;

use serde_json::{json, Value};
use support::{Engine, Output, Runner};

const LISTS: [(&str, &str); 3] = [("findings", "fingerprint"), ("scans", "createdAt"), ("repos", "defaultBranch")];

fn json_of(output: &Output) -> Value {
    serde_json::from_str(&output.stdout).unwrap_or_else(|why| panic!("{why}: {}{}", output.stdout, output.stderr))
}

#[test]
fn an_unknown_field_exits_2_and_lists_the_known_names() {
    let runner = Runner::new(&Engine::start());

    for (command, known) in LISTS {
        let output = runner.run(&[command, "--fields", "colour", "--json"], "");

        let error = json_of(&output)["error"].clone();
        assert_eq!((output.code, &error["code"]), (2, &json!("usage")), "{command}");
        let message = error["message"].as_str().unwrap();
        assert!(message.contains("colour") && message.contains(known), "{command}: {message}");
    }
}

#[test]
fn fields_without_json_exits_2() {
    let runner = Runner::new(&Engine::start());

    for (command, _) in LISTS {
        let output = runner.run(&[command, "--fields", "short"], "");

        assert_eq!(output.code, 2, "{command}: {}{}", output.stdout, output.stderr);
        assert!(output.stderr.contains("--fields"), "{command}: {}", output.stderr);
    }
}

#[test]
fn limit_takes_a_whole_number_from_1_up() {
    let runner = Runner::new(&Engine::start());

    for (command, _) in LISTS {
        for bad in ["0", "-1", "two", "1.5"] {
            let output = runner.run(&[command, "--limit", bad, "--json"], "");

            assert_eq!((output.code, json_of(&output)["error"]["code"].clone()), (2, json!("usage")), "{command} --limit {bad}");
        }
    }
}

#[test]
fn summary_with_fields_or_limit_exits_2_with_the_summary_message_whatever_else_is_wrong() {
    let runner = Runner::new(&Engine::start());
    let cases = [
        vec!["findings", "--summary", "--fields", "short"],
        vec!["findings", "--summary", "--limit", "1"],
        vec!["findings", "--summary", "--limit", "0", "--json"],
        vec!["findings", "--summary", "--limit", "two", "--json"],
        vec!["findings", "--summary", "--fields", "colour", "--json"],
    ];
    for args in cases {
        let output = runner.run(&args, "");

        assert_eq!(output.code, 2, "{args:?}: {}{}", output.stdout, output.stderr);
        assert!(output.stderr.contains("`--summary` does not go with `--fields` or `--limit`"), "{args:?}: {}", output.stderr);
    }
}
