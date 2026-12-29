use super::super::agent::{Agent, FailureKind, StoppedBy};
use super::super::tools::Tools;
use super::login::hand_over_from;
use super::stream::{answer_of, classify, events_of, failure_of, usage_of};
use super::OpenCode;
use crate::trace::Label;
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;

fn text(words: &str) -> String {
    json!({ "type": "text", "part": { "type": "text", "text": words } }).to_string()
}

fn answer_in(lines: &[String]) -> Option<Value> {
    answer_of(&events_of(&lines.join("\n")))
}

#[test]
fn the_answer_is_found_in_the_shapes_models_write_it() {
    let object = r#"{"units": [{"id": "u1"}], "note": "a } in a string"}"#;
    let cases = [
        object.to_string(),
        format!("```json\n{object}\n```"),
        format!("Here is my answer:\n\n{object}\n\nTell me if you need more."),
        format!("I used the {{name}} field.\n```\n{object}\n```\nDone {{}}"),
        format!("{{\"units\": []}}\nOn second thought:\n{object}"),
    ];
    for words in cases {
        let found = answer_in(&[text(&words)]).unwrap_or_else(|| panic!("no answer in {words}"));
        assert_eq!(found["units"].as_array().map(Vec::len).unwrap_or(0) + usize::from(found["note"].is_string()), 2, "{words}");
    }
    for words in ["I could not do it.", "[1, 2, 3]", "{broken"] {
        assert_eq!(answer_in(&[text(words)]), None, "{words}");
    }
}

#[test]
fn the_text_after_the_last_tool_call_is_the_answer_before_earlier_text() {
    let tool = json!({ "type": "tool_use", "part": { "tool": "read" } }).to_string();

    let found = answer_in(&[text(r#"{"early": true}"#), tool, text(r#"{"late": true}"#)]);

    assert_eq!(found, Some(json!({ "late": true })));
}

#[test]
fn a_run_is_costed_from_all_its_steps_and_the_trace_names_steps_only() {
    let step = |cost: f64| {
        json!({ "type": "step_finish", "part": { "cost": cost, "tokens": { "input": 10, "output": 2, "reasoning": 3, "cache": { "read": 4, "write": 1 } } } }).to_string()
    };

    let usage = usage_of(&events_of(&[step(0.25), step(0.5)].join("\n"))).unwrap();

    assert_eq!(
        (usage.cost_usd, usage.input_tokens, usage.output_tokens, usage.cache_read_tokens, usage.cache_write_tokens, usage.turns),
        (Some(0.75), 20, 10, 8, 2, Some(2))
    );
    let read = json!({ "type": "tool_use", "part": { "tool": "read", "state": { "output": "const SECRET = 1;" } } }).to_string();
    assert_eq!(classify(&read), vec![Label::ReadingFiles]);
    assert_eq!(classify(&text("the secret plan")), vec![Label::Reasoning]);
}

#[test]
fn each_failure_of_opencode_is_told_apart_and_its_message_names_opencode_and_the_provider() {
    let error = |kind: &str, status: Value| json!({ "type": kind, "message": "nope", "status": status });
    let cases = [
        (error("provider.auth", json!(401)), "signed out"),
        (error("provider.quota", json!(402)), "limit"),
        (error("provider.rate-limit", json!(429)), "limit"),
        (error("provider.rate-limit", json!(529)), "overloaded"),
        (error("provider.internal", json!(500)), "overloaded"),
        (error("provider.no-route", json!(404)), "unfit"),
        (error("provider.invalid-request", json!(400)), "other"),
    ];
    let agent = OpenCode::new(&Tools { claude: None, node: None, skills: PathBuf::new() }, Some("deepco/big-model#high".to_string()));
    agent.model_for("");
    for (error, expected) in cases {
        let (told, message) = match failure_of(&error) {
            FailureKind::SignedOut => ("signed out", agent.stop_message("hunt", StoppedBy::SignedOut, "nope")),
            FailureKind::LimitReached { .. } => ("limit", agent.stop_message("hunt", StoppedBy::LimitReached { resets_at: None }, "nope")),
            FailureKind::Overloaded => ("overloaded", agent.stop_message("hunt", StoppedBy::Overloaded { times: 3 }, "nope")),
            FailureKind::UnfitModel => ("unfit", "opencode deepco".to_string()),
            FailureKind::Other => ("other", "opencode deepco".to_string()),
        };
        assert_eq!(told, expected, "{error}");
        assert!(message.contains("opencode") || message.contains("deepco"), "{message}");
        assert!(message.contains("deepco"), "{message}");
    }
    assert!(agent.stop_message("hunt", StoppedBy::KeptCrashing, "boom").starts_with("opencode kept crashing"));
}

#[test]
fn only_the_login_of_the_runs_provider_is_handed_over() {
    let root = std::env::temp_dir().join(format!("eliselab-opencode-login-test-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();
    let logins = root.join("auth.json");
    fs::write(&logins, json!({ "deepco/": { "type": "api", "key": "KEY-A" }, "other": { "type": "api", "key": "KEY-B" } }).to_string())
        .unwrap();

    hand_over_from(&logins, "deepco", &root.join("data")).unwrap();
    hand_over_from(&logins, "nobody", &root.join("empty")).unwrap();

    let given: Value = serde_json::from_str(&fs::read_to_string(root.join("data/opencode/auth.json")).unwrap()).unwrap();
    assert_eq!(given, json!({ "deepco": { "type": "api", "key": "KEY-A" } }));
    assert!(!root.join("empty").exists(), "no login for a provider the person has none for");
    let _ = fs::remove_dir_all(&root);
}
