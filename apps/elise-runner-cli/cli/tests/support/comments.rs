use super::{data, decoded, invalid, query_value, refusal, text_problem, Engine, Request, SCOPE_REFUSED};
use serde_json::{json, Value};

pub const ME: &str = "c0000001-0000-4000-8000-000000000001";
pub const SOMEONE_ELSE: &str = "c0000002-0000-4000-8000-000000000002";

#[derive(Default)]
pub struct Notes {
    threads: Vec<(String, Value)>,
    signals: Vec<(String, Value)>,
    signals_off: bool,
    writes: Vec<String>,
}

impl Notes {
    pub(super) fn answer(&mut self, request: &Request, scope: &str) -> Option<(u16, String)> {
        let (route, query) = request.path.split_once('?').unwrap_or((request.path.as_str(), ""));
        let segments: Vec<&str> = route.trim_matches('/').split('/').collect();
        let body: Value = serde_json::from_str(&request.body).unwrap_or_default();
        let is_write = request.method != "GET";
        let reply = match (request.method.as_str(), segments.as_slice()) {
            ("GET", ["findings", "comments"]) => {
                let fingerprint = query_value(query, "fingerprint").unwrap_or_default();
                let events: Vec<&Value> = self.threads.iter().filter(|(print, _)| *print == fingerprint).map(|(_, event)| event).collect();
                data(json!({ "events": events }))
            }
            ("POST" | "PATCH", ["findings", "comments", ..]) if text_problem("body", &body["body"], 4000).is_some() => {
                invalid(&text_problem("body", &body["body"], 4000).unwrap_or_default())
            }
            ("POST", ["findings", "comments"]) => {
                let fingerprint = body["fingerprint"].as_str().unwrap_or_default().to_string();
                let comment = comment(&format!("c1000000-0000-4000-8000-{:012}", self.threads.len() + 1), ME, "Dev", body["body"].as_str());
                self.threads.push((fingerprint, comment.clone()));
                (201, json!({ "data": comment, "error": null }).to_string())
            }
            ("PATCH", ["findings", "comments", id]) => match self.comment_mut(id) {
                None => refusal(404, "Comment not found"),
                Some(found) if found["authorPartyId"] != ME => refusal(403, "Only the author can edit a comment"),
                Some(found) if !found["deletedAt"].is_null() => refusal(409, "A deleted comment cannot be edited"),
                Some(found) => {
                    found["body"] = body["body"].clone();
                    found["editedAt"] = json!("2026-11-21T09:00:00.000Z");
                    data(found.clone())
                }
            },
            ("DELETE", ["findings", "comments", id]) => match self.comment_mut(id) {
                None => refusal(404, "Comment not found"),
                Some(found) if found["authorPartyId"] != ME => refusal(403, "Only the author or an admin can delete this comment"),
                Some(found) if !found["deletedAt"].is_null() => refusal(409, "This comment is already deleted"),
                Some(found) => {
                    found["body"] = Value::Null;
                    found["deletedAt"] = json!("2026-11-21T09:30:00.000Z");
                    data(found.clone())
                }
            },
            ("GET", ["findings", "signals"]) => {
                let repo = decoded(&query_value(query, "repo").unwrap_or_default());
                let shown: Vec<&Value> = self
                    .signals
                    .iter()
                    .filter(|(name, signal)| !self.signals_off && repo.ends_with(name.as_str()) && signal["dismissedAt"].is_null())
                    .map(|(_, signal)| signal)
                    .collect();
                data(json!(shown))
            }
            ("POST", ["findings", "signals", id, "dismiss"]) => {
                match self
                    .signals
                    .iter_mut()
                    .map(|(_, signal)| signal)
                    .find(|signal| signal["id"] == *id && signal["dismissedAt"].is_null())
                {
                    Some(signal) => {
                        signal["dismissedAt"] = json!("2026-11-21T10:00:00.000Z");
                        data(json!({ "dismissed": true }))
                    }
                    None => refusal(404, "Signal not found"),
                }
            }
            ("GET" | "PUT", ["usage", "signals"]) if scope != "admin" => refusal(403, SCOPE_REFUSED),
            ("GET", ["usage", "signals"]) => data(json!({ "enabled": !self.signals_off })),
            ("PUT", ["usage", "signals"]) if !body["enabled"].is_boolean() => invalid("enabled: Invalid input: expected boolean"),
            ("PUT", ["usage", "signals"]) => {
                self.signals_off = body["enabled"] == false;
                data(json!({ "enabled": !self.signals_off }))
            }
            _ => return None,
        };
        if is_write && reply.0 < 300 {
            self.writes.push(format!("{} {} {}", request.method, request.path, request.body));
        }
        Some(reply)
    }

    fn comment_mut(&mut self, id: &str) -> Option<&mut Value> {
        self.threads.iter_mut().map(|(_, event)| event).find(|event| event["kind"] == "comment" && event["id"] == id)
    }
}

pub fn comment(id: &str, author: &str, name: &str, body: Option<&str>) -> Value {
    json!({
        "kind": "comment",
        "id": id,
        "authorPartyId": author,
        "authorName": name,
        "body": body,
        "createdAt": "2026-11-20T12:00:00.000Z",
        "editedAt": null,
        "deletedAt": null,
    })
}

pub fn decision(id: &str, status: &str, note: &str) -> Value {
    json!({
        "kind": "decision",
        "id": id,
        "actorName": "Mia",
        "status": status,
        "note": note,
        "acceptedUntil": null,
        "duplicateOf": null,
        "createdAt": "2026-11-20T11:00:00.000Z",
    })
}

pub fn signal(id: &str, kind: &str, fingerprint: &str, related: Option<&str>) -> Value {
    json!({
        "id": id,
        "kind": kind,
        "fingerprint": fingerprint,
        "relatedFingerprint": related,
        "probability": 0.87,
        "modelVersion": "noul-1",
        "createdAt": "2026-11-20T13:00:00.000Z",
        "dismissedAt": null,
    })
}

impl Engine {
    pub fn add_thread_event(&self, fingerprint: &str, event: Value) {
        self.state.lock().unwrap().notes.threads.push((fingerprint.to_string(), event));
    }

    pub fn add_signal(&self, repo: &str, signal: Value) {
        self.state.lock().unwrap().notes.signals.push((repo.to_string(), signal));
    }

    pub fn turn_signals_off(&self) {
        self.state.lock().unwrap().notes.signals_off = true;
    }

    pub fn signals_are_on(&self) -> bool {
        !self.state.lock().unwrap().notes.signals_off
    }

    pub fn note_writes(&self) -> Vec<String> {
        self.state.lock().unwrap().notes.writes.clone()
    }
}
