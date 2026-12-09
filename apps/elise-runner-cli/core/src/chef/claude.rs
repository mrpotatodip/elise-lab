use super::CHEF_TOKEN_VARIABLE;
use crate::store::{CLI_ACCESS_VARIABLE, TOKEN_VARIABLE};
use serde::Deserialize;
use serde_json::json;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

const JOB_LIMIT: Duration = Duration::from_secs(30 * 60);
const ERROR_TAIL: usize = 1000;

const SECRET_FILES: [&str; 8] = [
    "Read(**/.env)",
    "Read(**/.env.*)",
    "Read(**/.dev.vars)",
    "Read(**/.dev.vars.*)",
    "Read(**/*.pem)",
    "Read(**/*.key)",
    "Read(**/.npmrc)",
    "Read(**/.git/config)",
];

fn export_write_rules(checkout: &str) -> [String; 4] {
    let only_at_the_root = format!("/{checkout}/GLOSSARY-MAP.md");
    ["docs/adr/**", "**/docs/adr/**", "**/GLOSSARY.md", &only_at_the_root].map(|path| format!("Edit({path})"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Job {
    pub session_id: String,
    pub resume: bool,
    pub path: String,
    pub instructions: String,
    pub message: String,
}

fn args(chef_url: &str, job: &Job) -> Vec<String> {
    let header = format!("Bearer ${{{CHEF_TOKEN_VARIABLE}}}");
    let mcp =
        json!({ "mcpServers": { "chef": { "type": "http", "url": format!("{chef_url}/mcp"), "headers": { "Authorization": header } } } });
    let settings = json!({ "permissions": { "allow": export_write_rules(&job.path), "deny": SECRET_FILES } });
    let session = if job.resume { "--resume" } else { "--session-id" };
    [
        "--print",
        "--restricted",
        "--tools",
        "Read,Glob,Grep,Write,Edit",
        "--allowedTools",
        "mcp__chef",
        "--permission-mode",
        "dontAsk",
        "--strict-mcp-config",
        "--mcp-config",
        &mcp.to_string(),
        "--settings",
        &settings.to_string(),
        "--disable-slash-commands",
        "--no-chrome",
        session,
        &job.session_id,
    ]
    .map(String::from)
    .to_vec()
}

fn tail(text: &[u8]) -> String {
    let text = String::from_utf8_lossy(text);
    let text = text.trim();
    let skip = text.chars().count().saturating_sub(ERROR_TAIL);
    text.chars().skip(skip).collect()
}

pub(super) async fn run(claude: &Path, chef_url: &str, token: &str, job: &Job) -> Result<(), String> {
    let mut child = Command::new(claude)
        .args(args(chef_url, job))
        .current_dir(&job.path)
        .env(CHEF_TOKEN_VARIABLE, token)
        .env_remove(TOKEN_VARIABLE)
        .env_remove(CLI_ACCESS_VARIABLE)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| format!("Claude Code did not start: {error}"))?;
    let mut stdin = child.stdin.take().ok_or("Claude Code has no input")?;
    let prompt = format!("{}\n\n{}", job.instructions, job.message);
    stdin.write_all(prompt.as_bytes()).await.map_err(|error| format!("Claude Code did not take the job: {error}"))?;
    drop(stdin);
    let output = tokio::time::timeout(JOB_LIMIT, child.wait_with_output())
        .await
        .map_err(|_| "Claude Code ran for 30 minutes and was stopped".to_string())?
        .map_err(|error| format!("Claude Code could not be waited for: {error}"))?;
    if output.status.success() {
        return Ok(());
    }
    let said = if output.stderr.is_empty() { tail(&output.stdout) } else { tail(&output.stderr) };
    Err(format!("Claude Code ended with {}: {said}", output.status))
}
