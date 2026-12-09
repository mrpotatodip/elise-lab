use super::CHEF_TOKEN_VARIABLE;
use crate::scan::defined_options;
use crate::store::{CLI_ACCESS_VARIABLE, TOKEN_VARIABLE};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

const JOB_LIMIT: Duration = Duration::from_secs(30 * 60);
const ERROR_TAIL: usize = 1000;
const ASK_LIMIT: Duration = Duration::from_secs(30);

const NEEDED_OPTIONS: [&str; 13] = [
    "--print",
    "--restricted",
    "--tools",
    "--allowedTools",
    "--permission-mode",
    "--strict-mcp-config",
    "--mcp-config",
    "--settings",
    "--setting-sources",
    "--disable-slash-commands",
    "--no-chrome",
    "--session-id",
    "--resume",
];

const SECRET_FILES: [&str; 18] = [
    "Read(**/.env)",
    "Read(**/.env.*)",
    "Read(**/.envrc)",
    "Read(**/.dev.vars)",
    "Read(**/.dev.vars.*)",
    "Read(**/*.pem)",
    "Read(**/*.key)",
    "Read(**/*.p12)",
    "Read(**/id_*)",
    "Read(**/.npmrc)",
    "Read(**/.netrc)",
    "Read(**/.pypirc)",
    "Read(**/.aws/**)",
    "Read(**/.git/**)",
    "Read(**/.git/config)",
    "Read(**/.git-credentials)",
    "Read(**/credentials*)",
    "Read(**/secrets.*)",
];

#[cfg(debug_assertions)]
fn job_limit() -> Duration {
    let millis = std::env::var("ELISE_CHEF_JOB_LIMIT_MS").ok().and_then(|millis| millis.parse().ok());
    millis.map_or(JOB_LIMIT, Duration::from_millis)
}

#[cfg(not(debug_assertions))]
fn job_limit() -> Duration {
    JOB_LIMIT
}

const AGENT_FILES: [&str; 3] = ["Edit(**/CLAUDE.md)", "Edit(**/CLAUDE.local.md)", "Edit(**/AGENTS.md)"];

pub(super) fn is_glossary(path: &str) -> bool {
    let plain = |part: &str| {
        !part.is_empty()
            && !part.starts_with('.')
            && part != "node_modules"
            && part.chars().all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))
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
        "--setting-sources",
        "",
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
    let stdout = tokio::spawn(drain(child.stdout.take().ok_or("Claude Code has no output")?));
    let stderr = tokio::spawn(drain(child.stderr.take().ok_or("Claude Code has no output")?));
    let prompt = format!("{}\n\n{}", job.instructions, job.message);
    let limit = job_limit();
    let finished = tokio::time::timeout(limit, async {
        stdin.write_all(prompt.as_bytes()).await.map_err(|error| format!("Claude Code did not take the job: {error}"))?;
        drop(stdin);
        child.wait().await.map_err(|error| format!("Claude Code could not be waited for: {error}"))
    })
    .await;
    let status = match finished {
        Ok(status) => status,
        Err(_) => {
            let _ = child.kill().await;
            stdout.abort();
            stderr.abort();
            return Err(format!("Claude Code did not finish within {} and was stopped", spoken(limit)));
        }
    };
    let (stdout, stderr) = (stdout.await.unwrap_or_default(), stderr.await.unwrap_or_default());
    let status = match status {
        Ok(status) => status,
        Err(why) => {
            let _ = child.kill().await;
            return Err(why);
        }
    };
    if status.success() {
        return Ok(());
    }
    let said = if stderr.is_empty() { tail(&stdout) } else { tail(&stderr) };
    Err(format!("Claude Code ended with {status}: {said}"))
}

fn spoken(limit: Duration) -> String {
    match limit.as_secs() {
        0 => format!("{} ms", limit.as_millis()),
        seconds if seconds < 120 => format!("{seconds} seconds"),
        seconds => format!("{} minutes", seconds / 60),
    }
}

async fn drain(mut pipe: impl AsyncRead + Unpin) -> Vec<u8> {
    let (mut kept, mut chunk) = (Vec::new(), [0u8; 8192]);
    while let Ok(count) = pipe.read(&mut chunk).await {
        if count == 0 {
            break;
        }
        kept.extend_from_slice(&chunk[..count]);
        if kept.len() > ERROR_TAIL * 4 {
            kept.drain(..kept.len() - ERROR_TAIL * 4);
        }
    }
    kept
}

pub async fn check_claude(claude: &Path) -> Result<(), String> {
    let update = "Update it with `claude update`, then run `elise chef run` again.";
    let mut command = Command::new(claude);
    command.arg("--help").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let output = match tokio::time::timeout(ASK_LIMIT, command.output()).await {
        Ok(Ok(output)) if output.status.success() => output,
        _ => return Err(format!("Claude Code did not answer `claude --help`, so Chef cannot tell what it supports. {update}")),
    };
    let help = String::from_utf8_lossy(&output.stdout);
    let listed = defined_options(&help);
    let lacking: Vec<&str> = NEEDED_OPTIONS.into_iter().filter(|option| !listed.contains(option)).collect();
    if lacking.is_empty() {
        return Ok(());
    }
    Err(format!(
        "Claude Code on this computer has no {} option, and Chef needs it to limit what Claude may do. {update}",
        lacking.join(", ")
    ))
}
