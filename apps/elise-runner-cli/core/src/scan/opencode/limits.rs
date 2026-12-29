use serde_json::{json, Value};

pub(super) const INSTRUCTION_FILES: &[&str] =
    &["AGENTS.md", "CLAUDE.md", "CONTEXT.md", ".opencode", ".claude", ".agents", "opencode.json", "opencode.jsonc"];

pub(super) const PASSED_ON: [&str; 9] = [
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
];

pub(super) const ANSWER_ASK: &str =
    "Answer with one JSON object that matches this JSON Schema, and nothing else. Do not write text before or after it.";

fn rule(action: &str, effect: &str) -> Value {
    json!({ "action": action, "resource": "*", "effect": effect })
}

pub(super) fn config_content(files: bool) -> String {
    let mut permissions = vec![rule("*", "deny")];
    if files {
        permissions.extend(["read", "grep", "glob"].map(|action| rule(action, "allow")));
    }
    json!({ "update": "disable", "share": "disabled", "snapshots": false, "permissions": permissions }).to_string()
}

pub(super) fn args(model: &str, prompt: &str) -> Vec<String> {
    ["run", "--standalone", "--archived", "--format", "json", "-m", model, prompt].map(String::from).to_vec()
}

pub(super) fn with_effort(model: &str, effort: &str) -> String {
    if model.contains('#') {
        model.to_string()
    } else {
        format!("{model}#{effort}")
    }
}

pub(super) fn provider_of(model: &str) -> &str {
    model.split('/').next().filter(|_| model.contains('/')).unwrap_or("its provider")
}
