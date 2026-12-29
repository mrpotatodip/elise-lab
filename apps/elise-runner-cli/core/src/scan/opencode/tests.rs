use super::super::agent::{Agent, End, FailureKind, StoppedBy};
use super::login::hand_over_from;
use super::managed::{found_in, Managed};
use super::model_name::ModelName;
use super::run::{outcome_of, Waited};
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
    answer_of(&events_of(&lines.join("\n")), "{}")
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
    let limit = FailureKind::LimitReached { resets_at: None };
    let cases = [
        (error("provider.auth", json!(401)), FailureKind::SignedOut),
        (error("provider.quota", json!(402)), limit.clone()),
        (error("provider.free-limit", json!(429)), limit.clone()),
        (json!({ "type": "provider.rate-limit", "message": "Weekly usage limit reached", "status": 429 }), limit),
        (error("provider.rate-limit", json!(429)), FailureKind::Overloaded),
        (error("provider.rate-limit", json!(529)), FailureKind::Overloaded),
        (json!({ "type": "provider.internal", "message": "nope", "status": 503, "retryAfterMs": 3_600_000 }), FailureKind::Overloaded),
        (error("provider.internal", json!(500)), FailureKind::Overloaded),
        (error("provider.no-route", json!(404)), FailureKind::UnfitModel),
        (error("provider.no-route", json!(502)), FailureKind::UnfitModel),
        (error("provider.invalid-request", json!(400)), FailureKind::Other),
    ];
    for (error, expected) in cases {
        assert_eq!(failure_of(&error), expected, "{error}");
    }
    let agent = OpenCode::new(Some("deepco/big-model#high".to_string()));
    agent.model_for("");
    let stops = [
        (StoppedBy::SignedOut, "could not use your deepco login"),
        (StoppedBy::LimitReached { resets_at: None }, "Usage limit reached at deepco"),
        (StoppedBy::Overloaded { times: 3 }, "deepco was overloaded"),
    ];
    for (why, words) in stops {
        let message = agent.stop_message("hunt", why, "nope");
        assert!(message.contains(words) && message.contains("opencode"), "{message}");
    }
    assert!(agent.stop_message("hunt", StoppedBy::KeptCrashing, "boom").starts_with("opencode kept crashing"));
}

#[test]
fn an_error_the_model_is_not_fit_for_and_any_other_error_name_opencode_the_model_and_the_provider() {
    let line = |kind: &str| json!({ "type": "error", "error": { "type": kind, "message": "nope", "status": 400 } }).to_string();
    let ended = |kind: &str| {
        let waited = Waited::Exited { success: false, code: 1 };
        outcome_of(waited, 40, "deepco/big-model#high", "{}", &line(kind), "", PathBuf::new()).end
    };

    let End::Failed { said: unfit, .. } = ended("provider.no-route") else { panic!("not a failure") };
    let End::Failed { said: other, .. } = ended("provider.invalid-request") else { panic!("not a failure") };

    assert!(unfit.contains("opencode") && unfit.contains("deepco/big-model#high") && unfit.contains("at deepco"), "{unfit}");
    assert!(other.starts_with("opencode exited 1: nope"), "{other}");
}

#[test]
fn an_answer_that_is_an_object_of_the_wrong_shape_is_no_answer() {
    let schema = r#"{"type":"object","properties":{"entries":{"type":"array"},"architecture":{"type":"string"}},"required":["architecture","entries"]}"#;
    let ended = |words: &str| {
        let waited = Waited::Exited { success: true, code: 0 };
        outcome_of(waited, 40, "deepco/m#high", schema, &text(words), "", PathBuf::new())
    };

    let fitting = ended(r#"{"architecture": "a", "entries": []}"#);
    let missing = ended(r#"{"architecture": "a"}"#);
    let mistyped = ended(r#"{"architecture": 5, "entries": []}"#);
    let unrelated = ended(r#"{"note": "done"}"#);

    assert_eq!(fitting.end, End::Done);
    for outcome in [missing, mistyped, unrelated] {
        assert_eq!((outcome.end, outcome.answer), (End::NoAnswer, None));
    }
}

#[test]
fn a_policy_set_outside_the_runner_is_found_and_a_place_that_cannot_be_read_is_not_taken_as_absent() {
    let root = std::env::temp_dir().join(format!("eliselab-opencode-managed-test-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join("etc/opencode")).unwrap();
    let absent = root.join("Library/opencode");

    assert!(matches!(found_in(std::slice::from_ref(&absent)), Managed::Absent));
    assert!(matches!(found_in(&[absent.clone(), root.join("etc/opencode")]), Managed::Present(place) if place.ends_with("etc/opencode")));
    assert!(matches!(found_in(&[PathBuf::from("a\0b"), root.join("etc/opencode")]), Managed::Unclear(..)));
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn a_model_name_is_split_into_provider_name_and_effort_in_one_place() {
    let named = ModelName::parse("deepco/big-model#max");
    let bare = ModelName::parse("big-model");

    assert_eq!(
        (named.provider(), named.without_effort(), named.with_effort("high")),
        ("deepco", "deepco/big-model", "deepco/big-model#max".to_string())
    );
    assert_eq!(
        (bare.provider(), bare.without_effort(), bare.with_effort("high")),
        ("its provider", "big-model", "big-model#high".to_string())
    );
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
