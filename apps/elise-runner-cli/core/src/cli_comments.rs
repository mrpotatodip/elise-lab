use crate::engine_client::{Denied, EngineClient};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    pub id: String,
    pub author_name: Option<String>,
    pub body: Option<String>,
    pub created_at: String,
    pub edited_at: Option<String>,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    pub id: String,
    pub actor_name: Option<String>,
    pub status: String,
    pub note: Option<String>,
    pub accepted_until: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(tag = "kind")]
pub enum Event {
    #[serde(rename = "comment")]
    Comment(Comment),
    #[serde(rename = "decision")]
    Decision(Decision),
}

#[derive(Deserialize)]
struct Thread {
    events: Vec<Event>,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Signal {
    pub id: String,
    pub kind: String,
    pub fingerprint: String,
    pub related_fingerprint: Option<String>,
    pub probability: f64,
    pub model_version: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct SignalsSettings {
    pub enabled: bool,
}

pub async fn thread(client: &EngineClient<'_>, repo: &str, fingerprint: &str) -> Result<Vec<Event>, Denied> {
    let thread: Thread = client.get("/findings/comments", &[("repo", repo.to_string()), ("fingerprint", fingerprint.to_string())]).await?;
    Ok(thread.events)
}

pub async fn add(client: &EngineClient<'_>, repo: &str, fingerprint: &str, body: &str) -> Result<Comment, Denied> {
    client.post("/findings/comments", &json!({ "repo": repo, "fingerprint": fingerprint, "body": body })).await
}

pub async fn edit(client: &EngineClient<'_>, comment_id: &str, body: &str) -> Result<Comment, Denied> {
    client.patch(&format!("/findings/comments/{comment_id}"), &json!({ "body": body })).await
}

pub async fn delete(client: &EngineClient<'_>, comment_id: &str) -> Result<Comment, Denied> {
    client.delete(&format!("/findings/comments/{comment_id}")).await
}

pub async fn signals(client: &EngineClient<'_>, repo: &str) -> Result<Vec<Signal>, Denied> {
    client.get("/findings/signals", &[("repo", repo.to_string())]).await
}

pub async fn dismiss(client: &EngineClient<'_>, signal_id: &str) -> Result<Value, Denied> {
    client.post(&format!("/findings/signals/{signal_id}/dismiss"), &json!({})).await
}

pub async fn settings(client: &EngineClient<'_>) -> Result<SignalsSettings, Denied> {
    client.get("/usage/signals", &[]).await
}

pub async fn set_enabled(client: &EngineClient<'_>, enabled: bool) -> Result<SignalsSettings, Denied> {
    client.put("/usage/signals", &json!({ "enabled": enabled })).await
}

pub fn looks_like_id(text: &str) -> bool {
    text.len() == 36
        && text
            .char_indices()
            .all(|(at, character)| if matches!(at, 8 | 13 | 18 | 23) { character == '-' } else { character.is_ascii_hexdigit() })
}
