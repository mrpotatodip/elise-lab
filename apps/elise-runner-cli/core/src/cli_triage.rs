use crate::engine_client::{Denied, EngineClient};
use serde::Deserialize;
use serde_json::json;

#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct WeakSignal {
    pub id: String,
}

#[derive(Deserialize)]
struct Check {
    signal: Option<WeakSignal>,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub status: String,
    pub note: Option<String>,
    pub accepted_until: Option<String>,
}

pub async fn check_reason(client: &EngineClient<'_>, repo_url: &str, fingerprint: &str, note: &str) -> Result<Option<WeakSignal>, Denied> {
    let body = json!({ "repo": repo_url, "fingerprint": fingerprint, "note": note });
    Ok(client.post::<Check>("/findings/signals/weak-reason", &body).await?.signal)
}

pub async fn save(client: &EngineClient<'_>, body: &serde_json::Value) -> Result<Saved, Denied> {
    client.put("/findings/triage", body).await
}
