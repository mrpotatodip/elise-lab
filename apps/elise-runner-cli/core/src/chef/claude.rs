use super::CHEF_TOKEN_VARIABLE;
use crate::store::{CLI_ACCESS_VARIABLE, TOKEN_VARIABLE};
use serde::Deserialize;
use serde_json::{json, Value};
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

const AGENT_FILES: [&str; 3] = ["Edit(**/CLAUDE.md)", "Edit(**/CLAUDE.local.md)", "Edit(**/AGENTS.md)"];

fn is_glossary(path: &str) -> bool {
    let plain = |part: &str| {
        !part.is_empty() && !part.starts_with('.') && part.chars().all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    path.split('/').all(plain) && path.rsplit('/').next() == Some("GLOSSARY.md")
}

fn export_files(glossaries: &[String]) -> Vec<&str> {
    let mut files = vec!["docs/adr/[0-9][0-9][0-9][0-9]-*.md", "GLOSSARY-MAP.md", "GLOSSARY.md"];
    files.extend(glossaries.iter().map(String::as_str).filter(|path| is_glossary(path) && *path != "GLOSSARY.md"));
    files
}

fn permissions(checkout: &str, glossaries: &[String]) -> Value {
    let files = export_files(glossaries);
    let allow: Vec<String> = files.iter().map(|file| format!("Edit(/{checkout}/{file})")).collect();
    let beneath = files.iter().map(|file| format!("Edit(/{checkout}/{file}/*)"));
    let deny: Vec<String> = SECRET_FILES.into_iter().chain(AGENT_FILES).map(String::from).chain(beneath).collect();
    json!({ "allow": allow, "deny": deny })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Job {
    pub session_id: String,
    pub resume: bool,
    pub path: String,
    #[serde(default)]
    pub glossaries: Vec<String>,
    pub instructions: String,
    pub message: String,
}

fn args(chef_url: &str, job: &Job) -> Vec<String> {
    let header = format!("Bearer ${{{CHEF_TOKEN_VARIABLE}}}");
    let mcp =
        json!({ "mcpServers": { "chef": { "type": "http", "url": format!("{chef_url}/mcp"), "headers": { "Authorization": header } } } });
    let settings = json!({ "permissions": permissions(&job.path, &job.glossaries) });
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
