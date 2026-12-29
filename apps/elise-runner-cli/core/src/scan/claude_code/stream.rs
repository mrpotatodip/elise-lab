use super::super::agent::Usage;
use super::super::spend::money;
use crate::trace::Label;
use serde_json::Value;

pub(super) const NO_ANSWER_ENDS: [&str; 2] = ["error_max_structured_output_retries", "error_max_turns"];
pub(super) const BUDGET_END: &str = "error_max_budget_usd";

// What the agent itself said when it ended, from the `result` of its final JSON object: a refusal such as
// "You've hit your 5-hour limit" is only there, never in stderr. Cut to a length a person can read.
pub(super) fn agent_words(log: &str) -> Option<String> {
    let words = last_result(log)?["result"].as_str()?.trim().to_string();
    if words.is_empty() {
        return None;
    }
    Some(words.chars().take(400).collect())
}

// The agent's final JSON result: the log is one object, or has stray lines before it.
// A line the run was cut off in the middle of does not parse and is passed over; so is any object
// that is not a result, whatever text it holds.
pub(in super::super) fn last_result(log: &str) -> Option<Value> {
    let log = log.trim();
    let whole = serde_json::from_str::<Value>(log).ok();
    let lines = log.lines().rev().filter(|line| line.starts_with('{')).filter_map(|line| serde_json::from_str::<Value>(line).ok());
    whole.into_iter().chain(lines).find(|object| object["type"] == "result")
}

// -----
// How the agent ended. It ran out of its budget when its own JSON result says so, whatever exit
// code `claude` gives; only a full job has that path, because only a full job has a cap of its own
// kind. Anything else that is not a clean exit is a failure (Err), for the caller to describe.
// -----
#[derive(Debug, PartialEq)]
pub(in super::super) enum AgentEnd {
    Finished,
    CapReached,
}

pub(in super::super) fn agent_end(success: bool, log: &str, full: bool) -> Result<AgentEnd, ()> {
    if full && last_result(log).is_some_and(|result| result["subtype"] == BUDGET_END) {
        return Ok(AgentEnd::CapReached);
    }
    if success {
        Ok(AgentEnd::Finished)
    } else {
        Err(())
    }
}

pub(super) fn the_model_answered(log: &str) -> bool {
    log.lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .any(|line| line["type"] == "assistant" && line["message"]["model"] != "<synthetic>")
}

pub(super) fn answer_of(result: &Value) -> Option<Value> {
    let given = &result["structured_output"];
    if given.is_object() {
        return Some(given.clone());
    }
    serde_json::from_str::<Value>(result["result"].as_str()?.trim()).ok().filter(Value::is_object)
}

// What a result says its run cost, when that is a number the pool can use: finite and not below zero.
pub(in super::super) fn cost_of(result: &Value) -> Option<f64> {
    result["total_cost_usd"].as_f64().filter(|cost| cost.is_finite() && *cost >= 0.0)
}

pub(super) fn usage_of(result: &Value) -> Usage {
    let tokens = |name: &str| result["usage"][name].as_u64().unwrap_or(0);
    Usage {
        cost_usd: cost_of(result),
        input_tokens: tokens("input_tokens"),
        output_tokens: tokens("output_tokens"),
        cache_read_tokens: tokens("cache_read_input_tokens"),
        cache_write_tokens: tokens("cache_creation_input_tokens"),
        turns: result["num_turns"].as_u64(),
        duration_ms: result["duration_ms"].as_u64(),
    }
}

pub(in super::super) fn usage_line(total: &Usage) -> String {
    serde_json::json!({
        "type": "result",
        "total_cost_usd": money(total.cost_usd.unwrap_or(0.0)),
        "num_turns": total.turns.unwrap_or(0),
        "duration_ms": total.duration_ms.unwrap_or(0),
        "usage": {
            "input_tokens": total.input_tokens,
            "output_tokens": total.output_tokens,
            "cache_read_input_tokens": total.cache_read_tokens,
            "cache_creation_input_tokens": total.cache_write_tokens,
        },
    })
    .to_string()
}

pub(in super::super) fn classify(line: &str) -> Vec<Label> {
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return Vec::new();
    };
    if value["type"] != "assistant" {
        return Vec::new();
    }
    let Some(blocks) = value["message"]["content"].as_array() else {
        return Vec::new();
    };
    blocks
        .iter()
        .filter_map(|block| match block["type"].as_str()? {
            "thinking" | "text" => Some(Label::Reasoning),
            "tool_use" => Some(tool_label(block["name"].as_str().unwrap_or_default())),
            _ => None,
        })
        .collect()
}

fn tool_label(name: &str) -> Label {
    match name.to_ascii_lowercase().as_str() {
        "read" | "glob" => Label::ReadingFiles,
        "grep" => Label::Searching,
        "bash" => Label::RunningCommand,
        "write" | "edit" | "multiedit" | "notebookedit" => Label::Writing,
        _ => Label::CallingTool,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../packages/contracts/fixtures/trace-classifier");

    #[test]
    fn the_summed_usage_line_agrees_with_the_shared_fixture() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../packages/contracts/fixtures/usage-line/cases.json");
        let cases: Vec<serde_json::Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        assert!(!cases.is_empty());

        for case in cases.iter().filter(|case| case.get("usage").is_some()) {
            let usage: Usage = serde_json::from_value(case["usage"].clone()).unwrap();
            let line: serde_json::Value = serde_json::from_str(&usage_line(&usage)).unwrap();
            assert_eq!(line, case["line"], "{}", case["name"]);
        }
    }

    #[test]
    fn the_classifier_agrees_with_the_shared_fixture() {
        let stream = std::fs::read_to_string(format!("{FIXTURES}/agent-stream.ndjson")).unwrap();
        let expected: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(format!("{FIXTURES}/agent-stream.expected.json")).unwrap()).unwrap();
        let expected: Vec<Vec<String>> = serde_json::from_value(expected["lines"].clone()).unwrap();

        let given: Vec<Vec<String>> = stream
            .lines()
            .map(|line| {
                classify(line).into_iter().map(|label| serde_json::to_value(label).unwrap().as_str().unwrap().to_string()).collect()
            })
            .collect();

        assert_eq!(given, expected);
    }
}
