use crate::engine_client::{Denied, EngineClient};
use serde::{Deserialize, Serialize};
use serde_json::json;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tokens {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub month: String,
    pub budget_applies: Option<bool>,
    pub budget_usd: f64,
    pub allowance_usd: Option<f64>,
    pub spent_usd: f64,
    pub reserved_usd: f64,
    pub remaining_usd: f64,
    pub scans: u64,
    pub tokens: Tokens,
}

impl Usage {
    pub fn least_budget_usd(&self) -> f64 {
        ((self.spent_usd + self.reserved_usd) * 100.0).ceil() / 100.0
    }
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnthropicKey {
    pub source: String,
    pub last_four: Option<String>,
    pub updated_at: Option<String>,
}

pub async fn get_usage(client: &EngineClient<'_>) -> Result<Usage, Denied> {
    client.get("/usage", &[]).await
}

pub async fn set_budget(client: &EngineClient<'_>, monthly_budget_usd: Option<f64>) -> Result<Usage, Denied> {
    client.patch("/usage/budget", &json!({ "monthlyBudgetUsd": monthly_budget_usd })).await
}

pub async fn get_key(client: &EngineClient<'_>) -> Result<AnthropicKey, Denied> {
    client.get("/usage/anthropic-key", &[]).await
}

pub async fn set_key(client: &EngineClient<'_>, api_key: &str) -> Result<AnthropicKey, Denied> {
    client.put("/usage/anthropic-key", &json!({ "apiKey": api_key })).await
}

pub async fn remove_key(client: &EngineClient<'_>) -> Result<AnthropicKey, Denied> {
    client.delete("/usage/anthropic-key").await
}

pub fn key_problem(key: &str) -> Option<&'static str> {
    if !key.starts_with("sk-ant-") {
        return Some("The key does not start with `sk-ant-`.");
    }
    if !(20..=300).contains(&key.chars().count()) {
        return Some("The key is not 20 to 300 characters long.");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::key_problem;

    #[test]
    fn a_key_is_checked_against_the_engines_shape_without_echoing_it() {
        assert_eq!(key_problem("sk-ant-api03-abcdefghijklmnop"), None);
        assert!(key_problem("not-a-key-at-all-not-a-key").is_some());
        assert!(key_problem("sk-ant-short").is_some());
    }
}
