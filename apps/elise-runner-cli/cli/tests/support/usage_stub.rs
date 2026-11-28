use super::{data, invalid, refusal, Engine, Request, SCOPE_REFUSED};
use serde_json::{json, Value};

pub const REJECTED_KEY_PREFIX: &str = "sk-ant-rejected";

#[derive(Default)]
pub struct UsageState {
    usage: Option<Value>,
    key: Option<Value>,
    pub budget_patches: Vec<Value>,
    pub key_puts: Vec<Value>,
    pub key_removals: usize,
}

pub fn usage_json(budget: f64, spent: f64, reserved: f64, allowance: f64) -> Value {
    json!({
        "month": "2026-11",
        "budgetApplies": true,
        "budgetUsd": budget,
        "allowanceUsd": allowance,
        "spentUsd": spent,
        "reservedUsd": reserved,
        "remainingUsd": budget - spent - reserved,
        "scans": 7,
        "tokens": { "input": 1200, "output": 3400, "cacheRead": 560, "cacheWrite": 78 },
    })
}

impl Engine {
    pub fn set_usage(&self, usage: Value) {
        self.state.lock().unwrap().usage.usage = Some(usage);
    }

    pub fn set_key_state(&self, key: Value) {
        self.state.lock().unwrap().usage.key = Some(key);
    }

    pub fn budget_patches(&self) -> Vec<Value> {
        self.state.lock().unwrap().usage.budget_patches.clone()
    }

    pub fn key_puts(&self) -> Vec<Value> {
        self.state.lock().unwrap().usage.key_puts.clone()
    }

    pub fn key_removals(&self) -> usize {
        self.state.lock().unwrap().usage.key_removals
    }
}

fn platform_key() -> Value {
    json!({ "source": "platform", "lastFour": null, "updatedAt": null })
}

pub fn answer(request: &Request, segments: &[&str], scope: &str, usage: &mut UsageState) -> Option<(u16, String)> {
    let method = request.method.as_str();
    if !matches!(segments, ["usage"] | ["usage", "budget"] | ["usage", "anthropic-key"]) {
        return None;
    }
    if method != "GET" && scope != "admin" {
        return Some(refusal(403, SCOPE_REFUSED));
    }
    Some(match (method, segments) {
        ("GET", ["usage"]) => data(usage.usage.clone().unwrap_or_else(|| usage_json(50.0, 12.3, 4.0, 200.0))),
        ("PATCH", ["usage", "budget"]) => {
            let body: Value = serde_json::from_str(&request.body).unwrap_or_default();
            let cents = body["monthlyBudgetUsd"].as_f64().map(|usd| usd * 100.0);
            let shape_ok = match &body["monthlyBudgetUsd"] {
                Value::Null => body.get("monthlyBudgetUsd").is_some(),
                Value::Number(_) => cents.is_some_and(|cents| cents >= 0.0 && (cents - cents.round()).abs() < 1e-6),
                _ => false,
            };
            if !shape_ok {
                return Some(invalid("monthlyBudgetUsd: must be null or a number of at least 0 in whole cents"));
            }
            usage.budget_patches.push(body.clone());
            let current = usage.usage.clone().unwrap_or_else(|| usage_json(50.0, 12.3, 4.0, 200.0));
            let Some(asked) = body["monthlyBudgetUsd"].as_f64() else {
                return Some(data(current));
            };
            let (spent, reserved) = (current["spentUsd"].as_f64().unwrap_or(0.0), current["reservedUsd"].as_f64().unwrap_or(0.0));
            let allowance = current["allowanceUsd"].as_f64().unwrap_or(0.0);
            if asked > allowance {
                return Some(refusal(400, &format!("monthlyBudgetUsd: must be at most ${allowance}, the most this account may set")));
            }
            let next = usage_json(asked, spent, reserved, allowance);
            usage.usage = Some(next.clone());
            data(next)
        }
        ("GET", ["usage", "anthropic-key"]) => data(usage.key.clone().unwrap_or_else(platform_key)),
        ("PUT", ["usage", "anthropic-key"]) => {
            let body: Value = serde_json::from_str(&request.body).unwrap_or_default();
            let key = body["apiKey"].as_str().unwrap_or_default().trim();
            if !key.starts_with("sk-ant-") || !(20..=300).contains(&key.chars().count()) {
                return Some(invalid("apiKey: must start with sk-ant- and be 20 to 300 characters"));
            }
            usage.key_puts.push(body.clone());
            if key.starts_with(REJECTED_KEY_PREFIX) {
                return Some(refusal(400, &format!("Anthropic rejected the key {key}")));
            }
            let last_four: String = key.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
            let saved = json!({ "source": "account", "lastFour": last_four, "updatedAt": "2026-11-28T09:00:00.000Z" });
            usage.key = Some(saved.clone());
            data(saved)
        }
        ("DELETE", ["usage", "anthropic-key"]) => {
            usage.key_removals += 1;
            usage.key = Some(platform_key());
            data(platform_key())
        }
        _ => return None,
    })
}
