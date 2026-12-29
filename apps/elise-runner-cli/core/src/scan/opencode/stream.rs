use super::super::agent::{FailureKind, Usage};
use crate::trace::{iso_of, Label};
use serde_json::Value;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const SAID_MAX: usize = 400;

pub(super) fn events_of(log: &str) -> Vec<Value> {
    log.lines().filter_map(|line| serde_json::from_str::<Value>(line).ok()).filter(|event| event["type"].is_string()).collect()
}

pub(super) fn the_model_answered(events: &[Value]) -> bool {
    events.iter().any(|event| matches!(event["type"].as_str(), Some("text" | "step_finish")))
}

pub(super) fn usage_of(events: &[Value]) -> Option<Usage> {
    let steps: Vec<&Value> = events.iter().filter(|event| event["type"] == "step_finish").collect();
    if steps.is_empty() {
        return None;
    }
    let mut total = Usage { turns: Some(steps.len() as u64), ..Usage::default() };
    let mut cost = 0.0;
    for step in steps {
        let part = &step["part"];
        cost += part["cost"].as_f64().filter(|cost| cost.is_finite() && *cost >= 0.0).unwrap_or(0.0);
        let tokens = &part["tokens"];
        total.input_tokens += tokens["input"].as_u64().unwrap_or(0);
        total.output_tokens += tokens["output"].as_u64().unwrap_or(0) + tokens["reasoning"].as_u64().unwrap_or(0);
        total.cache_read_tokens += tokens["cache"]["read"].as_u64().unwrap_or(0);
        total.cache_write_tokens += tokens["cache"]["write"].as_u64().unwrap_or(0);
    }
    total.cost_usd = Some(cost);
    Some(total)
}

pub(super) fn error_of(events: &[Value]) -> Option<&Value> {
    events.iter().rev().find(|event| event["type"] == "error").map(|event| &event["error"])
}

pub(super) fn said_of(error: &Value) -> String {
    let words = error["message"].as_str().map(str::trim).filter(|words| !words.is_empty()).or(error["type"].as_str()).unwrap_or("an error");
    words.chars().take(SAID_MAX).collect::<String>().trim_end_matches('.').to_string()
}

pub(super) fn failure_of(error: &Value) -> FailureKind {
    let status = error["status"].as_u64();
    match (error["type"].as_str().unwrap_or_default(), status) {
        ("provider.no-route", _) => FailureKind::UnfitModel,
        ("provider.auth", _) | (_, Some(401 | 403)) => FailureKind::SignedOut,
        _ if is_a_limit(error) => FailureKind::LimitReached { resets_at: resets_at(error) },
        ("provider.rate-limit" | "provider.internal", _) | (_, Some(408 | 429 | 500..=599)) => FailureKind::Overloaded,
        _ => FailureKind::Other,
    }
}

const TOO_LONG_TO_WAIT_OUT_MS: u64 = 10 * 60 * 1000;

fn is_a_limit(error: &Value) -> bool {
    matches!(error["type"].as_str(), Some("provider.quota" | "provider.free-limit"))
        || error["message"].as_str().is_some_and(|words| words.to_lowercase().contains("usage limit reached"))
        || (error["type"] == "provider.rate-limit" && error["retryAfterMs"].as_u64().is_some_and(|wait| wait >= TOO_LONG_TO_WAIT_OUT_MS))
}

fn resets_at(error: &Value) -> Option<String> {
    let wait = Duration::from_millis(error["retryAfterMs"].as_u64()?);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?;
    now.checked_add(wait).map(iso_of)
}

pub(super) fn fits(answer: &Value, schema: &str) -> bool {
    let Ok(schema) = serde_json::from_str::<Value>(schema) else { return true };
    let Some(object) = answer.as_object() else { return false };
    let required = schema["required"].as_array().into_iter().flatten().filter_map(Value::as_str);
    let properties = schema["properties"].as_object().into_iter().flatten();
    required.into_iter().all(|name| object.contains_key(name))
        && properties.into_iter().all(|(name, property)| object.get(name).is_none_or(|value| is_of_type(value, &property["type"])))
}

fn is_of_type(value: &Value, kinds: &Value) -> bool {
    let is_one = |kind: &str| match kind {
        "object" => value.is_object(),
        "array" => value.is_array(),
        "string" => value.is_string(),
        "boolean" => value.is_boolean(),
        "integer" => value.is_i64() || value.is_u64(),
        "number" => value.is_number(),
        "null" => value.is_null(),
        _ => true,
    };
    match kinds {
        Value::String(kind) => is_one(kind),
        Value::Array(kinds) => kinds.iter().filter_map(Value::as_str).any(is_one),
        _ => true,
    }
}

pub(super) fn answer_of(events: &[Value], schema: &str) -> Option<Value> {
    let texts: Vec<&str> =
        events.iter().filter(|event| event["type"] == "text").filter_map(|event| event["part"]["text"].as_str()).collect();
    let mut after_tools = String::new();
    for event in events {
        match event["type"].as_str() {
            Some("tool_use") => after_tools.clear(),
            Some("text") => after_tools.push_str(event["part"]["text"].as_str().unwrap_or_default()),
            _ => {}
        }
    }
    std::iter::once(after_tools.as_str()).chain(texts.into_iter().rev()).filter_map(last_object_in).find(|answer| fits(answer, schema))
}

fn last_object_in(text: &str) -> Option<Value> {
    let mut found: Option<(usize, Value)> = None;
    let mut at = 0;
    while let Some(start) = text[at..].find('{').map(|offset| at + offset) {
        let mut values = serde_json::Deserializer::from_str(&text[start..]).into_iter::<Value>();
        match values.next() {
            Some(Ok(value)) if value.is_object() => {
                let size = values.byte_offset();
                at = start + size;
                if found.as_ref().is_none_or(|(biggest, _)| size >= *biggest) {
                    found = Some((size, value));
                }
            }
            _ => at = start + 1,
        }
    }
    found.map(|(_, value)| value)
}

pub(in super::super) fn classify(line: &str) -> Vec<Label> {
    let Ok(event) = serde_json::from_str::<Value>(line) else {
        return Vec::new();
    };
    match event["type"].as_str() {
        Some("text" | "reasoning") => vec![Label::Reasoning],
        Some("tool_use") => vec![match event["part"]["tool"].as_str().unwrap_or_default().to_ascii_lowercase().as_str() {
            "read" | "glob" | "list" => Label::ReadingFiles,
            "grep" => Label::Searching,
            _ => Label::CallingTool,
        }],
        _ => Vec::new(),
    }
}
