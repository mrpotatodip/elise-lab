use super::CHEF_TOKEN_VARIABLE;
use crate::scan::{claude_command, lacking_options, start_when_free, Stop, Tools};
use crate::store::CLI_ACCESS_VARIABLE;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::task::JoinHandle;
use tokio::time::timeout;

const JOB_LIMIT: Duration = Duration::from_secs(30 * 60);
const DRAIN_LIMIT: Duration = Duration::from_secs(3);
const ERROR_TAIL: usize = 1000;
const CLAUDE_MDS_VARIABLE: &str = "CLAUDE_CODE_DISABLE_CLAUDE_MDS";

const MORE_OPTIONS: [&str; 8] =
    ["--print", "--restricted", "--allowedTools", "--mcp-config", "--settings", "--disable-slash-commands", "--session-id", "--resume"];

const SECRET_FILES: [&str; 17] = [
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

fn is_glossary(path: &str) -> bool {
    let plain = |part: &str| {
        !part.is_empty()
            && !part.starts_with('.')
            && part != "node_modules"
            && part.chars().all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    path.split('/').all(plain) && path.rsplit('/').next() == Some("GLOSSARY.md")
}

pub(super) fn require_glossary(path: &str) -> Result<(), String> {
    if is_glossary(path) {
        Ok(())
    } else {
        Err(format!("{path} is not a glossary path the Runner reads"))
    }
}

fn export_files(glossaries: &[String]) -> Result<Vec<&str>, String> {
    let mut files = vec!["docs/adr/[0-9][0-9][0-9][0-9]-*.md", "GLOSSARY-MAP.md", "GLOSSARY.md"];
    for path in glossaries {
        require_glossary(path)?;
        if path != "GLOSSARY.md" {
            files.push(path);
        }
    }
    Ok(files)
}

fn permissions(checkout: &str, glossaries: &[String]) -> Result<Value, String> {
    let files = export_files(glossaries)?;
    let allow: Vec<String> = files.iter().map(|file| format!("Edit(/{checkout}/{file})")).collect();
    let beneath = files.iter().map(|file| format!("Edit(/{checkout}/{file}/*)"));
    let deny: Vec<String> = SECRET_FILES.into_iter().chain(AGENT_FILES).map(String::from).chain(beneath).collect();
    Ok(json!({ "allow": allow, "deny": deny }))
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

fn args(chef_url: &str, job: &Job) -> Result<Vec<String>, String> {
    let header = format!("Bearer ${{{CHEF_TOKEN_VARIABLE}}}");
    let mcp =
        json!({ "mcpServers": { "chef": { "type": "http", "url": format!("{chef_url}/mcp"), "headers": { "Authorization": header } } } });
    let settings = json!({ "permissions": permissions(&job.path, &job.glossaries)? });
    let session = if job.resume { "--resume" } else { "--session-id" };
    Ok([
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
    .to_vec())
}

fn tail(text: &[u8]) -> String {
    let text = String::from_utf8_lossy(text);
    let text = text.trim();
    let skip = text.chars().count().saturating_sub(ERROR_TAIL);
    text.chars().skip(skip).collect()
}

type Kept = Arc<Mutex<Vec<u8>>>;

pub(super) async fn run(claude: &Path, chef_url: &str, token: &str, job: &Job, stop: &Stop) -> Result<(), String> {
    if stop.is_stopped() {
        return Err(HELPER_STOPPED.to_string());
    }
    let args = args(chef_url, job)?;
    let mut command = claude_command(Some(claude), None)?;
    command
        .args(args)
        .current_dir(&job.path)
        .env_remove(CLAUDE_MDS_VARIABLE)
        .env_remove(CLI_ACCESS_VARIABLE)
        .env(CHEF_TOKEN_VARIABLE, token)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = start_when_free(|| command.spawn()).await.map_err(|error| format!("Claude Code did not start: {error}"))?;
    let mut stdin = child.stdin.take().ok_or("Claude Code has no input")?;
    let (out, err) = (Kept::default(), Kept::default());
    let mut out_task = tokio::spawn(drain(child.stdout.take().ok_or("Claude Code has no output")?, out.clone()));
    let mut err_task = tokio::spawn(drain(child.stderr.take().ok_or("Claude Code has no output")?, err.clone()));
    let prompt = format!("{}\n\n{}", job.instructions, job.message);
    let limit = job_limit();
    let finished = tokio::select! {
        finished = timeout(limit, async {
            let wrote = stdin.write_all(prompt.as_bytes()).await;
            drop(stdin);
            (wrote, child.wait().await)
        }) => Some(finished),
        _ = stop.stopped() => None,
    };
    let Some(finished) = finished else {
        let _ = child.kill().await;
        out_task.abort();
        err_task.abort();
        return Err(HELPER_STOPPED.to_string());
    };
    let Ok((wrote, status)) = finished else {
        let _ = child.kill().await;
        out_task.abort();
        err_task.abort();
        return Err(format!("Claude Code did not finish within {} and was stopped", spoken(limit)));
    };
    let (stdout, stderr) = tokio::join!(settled(&mut out_task, &out), settled(&mut err_task, &err));
    let said = if stderr.is_empty() { tail(&stdout) } else { tail(&stderr) };
    if let Err(error) = wrote {
        return Err(format!("Claude Code did not take the job: {error}: {said}"));
    }
    let status = match status {
        Ok(status) => status,
        Err(why) => {
            let _ = child.kill().await;
            return Err(format!("Claude Code could not be waited for: {why}"));
        }
    };
    if status.success() {
        return Ok(());
    }
    Err(format!("Claude Code ended with {status}: {said}"))
}

const HELPER_STOPPED: &str = "Claude Code was stopped because the helper was stopped";

async fn settled(task: &mut JoinHandle<()>, kept: &Kept) -> Vec<u8> {
    if timeout(DRAIN_LIMIT, &mut *task).await.is_err() {
        task.abort();
    }
    kept.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone()
}

fn spoken(limit: Duration) -> String {
    match limit.as_secs() {
        0 => format!("{} ms", limit.as_millis()),
        seconds if seconds < 120 => format!("{seconds} seconds"),
        seconds => format!("{} minutes", seconds / 60),
    }
}

async fn drain(mut pipe: impl AsyncRead + Unpin, kept: Kept) {
    let mut chunk = [0u8; 8192];
    while let Ok(count) = pipe.read(&mut chunk).await {
        if count == 0 {
            break;
        }
        let mut kept = kept.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        kept.extend_from_slice(&chunk[..count]);
        if kept.len() > ERROR_TAIL * 4 {
            let extra = kept.len() - ERROR_TAIL * 4;
            kept.drain(..extra);
        }
    }
}

pub async fn check_claude(claude: &Path) -> Result<(), String> {
    let update = "Update it with `claude update`, then run `elise chef run` again.";
    let tools = Tools { claude: Some(claude.to_path_buf()), node: None, skills: PathBuf::new() };
    match lacking_options(&tools, &MORE_OPTIONS, &Stop::never()).await {
        None => Err(format!("Claude Code did not answer `claude --help`, so Chef cannot tell what it supports. {update}")),
        Some(lacking) if lacking.is_empty() => Ok(()),
        Some(lacking) => Err(format!(
            "Claude Code on this computer has no {} option, and Chef needs it to limit what Claude may do. {update}",
            lacking.join(", ")
        )),
    }
}
