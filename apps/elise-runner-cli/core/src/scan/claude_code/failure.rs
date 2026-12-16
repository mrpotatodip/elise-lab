use super::super::agent::FailureKind;
use super::super::files::tail;
use crate::trace::iso_of;
use serde_json::Value;
use std::time::Duration;

const SAID_MAX: usize = 400;
const OUTAGE_ERRORS: [&str; 4] = ["connection_failed", "stream_idle_timeout", "no_response", "computer_slept"];
const LIMIT_WORDS: [&str; 3] = ["usage limit reached", "out of usage credits", "org is out of usage"];
const OUTAGE_WORDS: [&str; 7] = [
    "overloaded",
    "temporarily limiting requests",
    "temporarily unavailable",
    "internal server error",
    "unable to connect to api",
    "connection error",
    "request timed out",
];

const ACCOUNT_ERRORS: [&str; 3] = ["authentication_failed", "oauth_org_not_allowed", "billing_error"];
const ACCOUNT_WORDS: [&str; 8] = [
    "please run /login",
    "not logged in",
    "invalid api key",
    "authentication_error",
    "oauth token has expired",
    "oauth token revoked",
    "credit balance is too low",
    "organization has been disabled",
];

pub(super) fn exited(code: i32, told: &str) -> String {
    format!("claude exited {code}: {told}")
}

fn of_claude(result: Option<&Value>) -> Option<&Value> {
    result.filter(|result| result["is_error"] == true)
}

fn words_of(result: Option<&Value>) -> Option<&str> {
    of_claude(result).and_then(|result| result["result"].as_str()).map(str::trim).filter(|words| !words.is_empty())
}

pub(super) fn said_of(code: i32, result: Option<&Value>, log: &str, errors: &str) -> String {
    let told = match words_of(result) {
        Some(words) => words.chars().take(SAID_MAX).collect::<String>(),
        None if errors.trim().is_empty() => tail(log.trim(), 600),
        None => tail(errors.trim(), 1500),
    };
    exited(code, told.trim())
}

pub(super) fn failure_of(result: Option<&Value>, log: &str, errors: &str) -> FailureKind {
    let of_claude = of_claude(result);
    let text = words_of(result).unwrap_or_else(|| errors.trim()).to_lowercase();
    let status = of_claude.and_then(|result| result["api_error_status"].as_u64());
    let kind = of_claude.and_then(|result| result["api_error"].as_str()).unwrap_or_default();
    let refused = refused_until(log).filter(|_| status.is_none_or(|status| status == 429));
    if kind == "usage_limit_reached" || names_a_limit(&text) || refused.is_some() {
        let resets_at = refused.flatten().map(|seconds| iso_of(Duration::from_secs(seconds)));
        return FailureKind::LimitReached { resets_at };
    }
    let refused_status = status.or_else(|| status_named(&text)).is_some_and(|status| matches!(status, 401..=403));
    if refused_status || ACCOUNT_ERRORS.contains(&kind) || ACCOUNT_WORDS.iter().any(|words| text.contains(words)) {
        return FailureKind::SignedOut;
    }
    let outage = match status {
        Some(status) => is_outage_status(status),
        None => OUTAGE_ERRORS.contains(&kind) || names_an_outage(&text),
    };
    if outage {
        FailureKind::Overloaded
    } else {
        FailureKind::Other
    }
}

fn refused_until(log: &str) -> Option<Option<u64>> {
    let events = log.lines().rev().filter_map(|line| serde_json::from_str::<Value>(line).ok());
    let info = events.filter(|event| event["type"] == "rate_limit_event").map(|event| event["rate_limit_info"].clone()).next()?;
    let covered = info["overageStatus"].as_str().is_some_and(|status| status.starts_with("allowed"));
    (info["status"] == "rejected" && !covered).then(|| info["resetsAt"].as_u64())
}

fn names_a_limit(text: &str) -> bool {
    let hit = ["you've hit your", "you've reached your"].iter().any(|start| text.contains(start)) && text.contains("limit");
    hit || LIMIT_WORDS.iter().any(|words| text.contains(words))
}

fn is_outage_status(status: u64) -> bool {
    matches!(status, 408 | 429 | 500..=599)
}

fn names_an_outage(text: &str) -> bool {
    if text.contains("certificate") {
        return false;
    }
    status_named(text).is_some_and(is_outage_status) || OUTAGE_WORDS.iter().any(|words| text.contains(words))
}

fn status_named(text: &str) -> Option<u64> {
    text.split("api error: ").nth(1).and_then(|rest| rest.get(..3)).and_then(|digits| digits.parse().ok())
}

pub(super) fn limit_message(phase: &str, said: &str, resets_at: Option<&str>) -> String {
    let reset = match resets_at.filter(|_| !said.contains("resets")) {
        Some(when) => format!(" The limit resets at {when} (UTC)."),
        None => String::new(),
    };
    format!("Claude usage limit reached during the {phase} phase, so no more runs were started. {said}.{reset} Resume this Scan after the limit resets: finished work is kept.")
}

pub(super) fn account_message(phase: &str, said: &str) -> String {
    format!("Claude refused this computer's login or account during the {phase} phase, so no more runs were started. {said}. Sign in again with `claude auth login`, or fix the account. Resume this Scan after that: finished work is kept.")
}

pub(super) fn crashes_message(phase: &str, said: &str) -> String {
    format!("Claude Code kept crashing during the {phase} phase, in more than one job with no answer between, so the Scan stopped. The last: {said}. Resume this Scan to continue: finished work is kept.")
}

pub(super) fn outage_message(phase: &str, times: u32, said: &str) -> String {
    let times = if times == 3 { "three".to_string() } else { times.to_string() };
    format!("Claude was overloaded or could not be reached {times} times in a row during the {phase} phase, so the Scan stopped. The last: {said}. Resume this Scan to continue: finished work is kept.")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn error(fields: Value) -> Value {
        let mut result = json!({ "type": "result", "subtype": "success", "is_error": true });
        for (name, value) in fields.as_object().unwrap() {
            result[name] = value.clone();
        }
        result
    }

    fn kind(result: Option<Value>, log: &str, errors: &str) -> &'static str {
        match failure_of(result.as_ref(), log, errors) {
            FailureKind::SignedOut => "account",
            FailureKind::UnfitModel => "model",
            FailureKind::Overloaded => "outage",
            FailureKind::LimitReached { .. } => "limit",
            FailureKind::Other => "crash",
        }
    }

    #[test]
    fn a_failed_run_is_an_outage_a_usage_limit_or_a_crash() {
        let results = [
            ("limit", json!({"result": "You've hit your 5-hour limit · resets 5:40pm (Pacific/Auckland)", "api_error_status": 429})),
            ("limit", json!({"result": "You've hit your session limit"})),
            ("limit", json!({"result": "You're out of usage credits · resets 3pm"})),
            ("limit", json!({"api_error": "usage_limit_reached", "result": "No more for now"})),
            ("outage", json!({"result": "Server is temporarily limiting requests (not your usage limit)", "api_error_status": 429})),
            ("outage", json!({"result": "API Error: Repeated 529 Overloaded errors"})),
            ("outage", json!({"result": "API Error: 500 Internal server error"})),
            ("outage", json!({"api_error": "connection_failed", "result": "No route"})),
            ("outage", json!({"result": "Request timed out"})),
            ("account", json!({"result": "Invalid API key · Please run /login", "api_error_status": 401})),
            ("account", json!({"result": "Credit balance is too low", "api_error_status": 400})),
            ("account", json!({"api_error": "authentication_failed", "result": "No"})),
            ("account", json!({"result": "API Error: 403 Forbidden"})),
            ("crash", json!({"result": "Unable to connect to API: SSL certificate has expired"})),
            ("crash", json!({"result": "API Error: 400 the request is invalid"})),
        ];
        for (expected, fields) in results {
            assert_eq!(kind(Some(error(fields.clone())), "", ""), expected, "{fields}");
        }
        assert_eq!(kind(None, "", "API Error: Connection error."), "outage");
        assert_eq!(kind(None, "", "the agent said: boom"), "crash");
    }

    #[test]
    fn the_words_of_an_answer_that_is_no_error_are_not_read_as_claudes() {
        let answered = json!({ "type": "result", "subtype": "success", "is_error": false, "result": "The server is overloaded." });

        assert_eq!(kind(Some(answered), "", ""), "crash");
    }

    #[test]
    fn a_refused_rate_limit_event_gives_the_reset_time_the_words_lack() {
        let log =
            r#"{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":1796319600,"rateLimitType":"five_hour"}}"#;
        let result = error(json!({"api_error_status": 429, "result": "Request refused"}));

        let FailureKind::LimitReached { resets_at } = failure_of(Some(&result), log, "") else {
            panic!("not read as a usage limit");
        };

        let said = said_of(1, Some(&result), log, "");
        let message = limit_message("hunt", &said, resets_at.as_deref());
        assert!(message.contains("The limit resets at 2026-12-03T17:40:00.000Z (UTC)."), "{message}");
    }
}
