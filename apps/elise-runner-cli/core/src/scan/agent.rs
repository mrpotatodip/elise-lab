use super::control::{Stop, STOPPED};
use super::files::{append_to_log, tail, LIVE_FINDINGS_FILE};
use super::job::Job;
use super::limits::agent_args;
use super::phases::{capitalized, run_label};
use super::tools::{agent_path, Tools};
use crate::git_token;
use crate::live;
use crate::store::TOKEN_VARIABLE;
use crate::trace;
use std::fs;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;
use tokio::time::sleep;
use tokio::time::timeout;

// A job with one prompt (an older engine) is one run of the agent under this limit.
pub(super) const AGENT_TIMEOUT: Duration = Duration::from_secs(40 * 60);

const TIMED_OUT: &str = "timed out";

pub(super) const BUSY_TRIES: u64 = 5;

pub(super) async fn start_when_free<T>(mut start: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    for attempt in 1..BUSY_TRIES {
        match start() {
            Err(error) if error.kind() == std::io::ErrorKind::ExecutableFileBusy => sleep(Duration::from_millis(50 * attempt)).await,
            started => return started,
        }
    }
    start()
}

fn is_batch_file(program: &Path) -> bool {
    program.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat"))
}

// How one run of the agent ended: Err is a sentence for the dashboard (it names the Phase, when
// there is one), and the agent's own final JSON result is there whenever it printed one.
pub(super) struct AgentRun {
    pub(super) end: Result<AgentEnd, String>,
    pub(super) result: Option<serde_json::Value>,
    pub(super) stdout: String,
    pub(super) findings: Vec<serde_json::Value>,
}

fn claude_of(tools: &Tools) -> Result<&Path, String> {
    tools.claude.as_deref().ok_or_else(|| "Claude Code is not installed on this computer, or this app cannot find it. Install it from https://claude.com/claude-code and sign in, then start the scan again.".to_string())
}

pub(super) fn claude_command(tools: &Tools) -> Result<Command, String> {
    let claude = claude_of(tools)?;
    let bin_dir = claude.parent().map(Path::to_path_buf).unwrap_or_default();
    let mut command = Command::new(claude);
    command
        .env("PATH", agent_path(&bin_dir, tools.node.as_deref()))
        // The person's own login does the work. A key in the environment would be used instead.
        .env_remove("ANTHROPIC_API_KEY")
        .env_remove("ANTHROPIC_AUTH_TOKEN")
        .env_remove(TOKEN_VARIABLE)
        .env_remove(git_token::VARIABLE)
        .env("ENABLE_CLAUDEAI_MCP_SERVERS", "false")
        .env("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1");
    Ok(command)
}

// One run of `claude` on one prompt, within `limit`, offered the tools in `offered` and no others.
// A Phase writes its own log and error file and adds its output to `agent.log`, the Scan's log, which
// the engine reads the cost from; a single run writes `agent.log` itself. `Err` here is a run that did
// not start; one that outran its limit or failed is `Ok` with its `end` an `Err`, so its spend counts.
#[allow(clippy::too_many_arguments)]
pub(super) async fn run_agent(
    tools: &Tools,
    work: &Path,
    job: &Job,
    offered: &[&str],
    prompt: &str,
    budget_usd: f64,
    phase: Option<&str>,
    limit: Duration,
    stop: &Stop,
) -> Result<AgentRun, String> {
    if stop.is_stopped() {
        return Err(STOPPED.to_string());
    }
    let mut command = claude_command(tools)?;

    let (log_name, err_name) = match phase {
        Some(phase) => (format!("agent-{phase}.log"), format!("agent-{phase}.err")),
        None => ("agent.log".to_string(), "agent.err".to_string()),
    };
    let log = fs::File::create(work.join(&log_name)).map_err(|e| format!("Could not open the agent log: {e}"))?;
    let err = fs::File::create(work.join(&err_name)).map_err(|e| format!("Could not open the agent log: {e}"))?;
    let mut args = agent_args(job, offered, prompt, budget_usd);
    let prompt_on_stdin = is_batch_file(claude_of(tools)?);
    if prompt_on_stdin {
        args.truncate(args.len() - 2);
    }
    command
        .args(args)
        .current_dir(work)
        .stdin(if prompt_on_stdin { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(err))
        .kill_on_drop(true);
    let mut child = start_when_free(|| command.spawn()).await.map_err(|e| format!("Could not start Claude Code: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        use tokio::io::AsyncWriteExt;
        stdin.write_all(prompt.as_bytes()).await.map_err(|e| format!("Could not give Claude Code the prompt: {e}"))?;
    }

    let following = trace::follow(&work.join(&log_name), phase);
    let pushing = live::follow(&work.join("out").join(LIVE_FINDINGS_FILE));
    let waited = tokio::select! {
        waited = timeout(limit, child.wait()) => waited.map_err(|_| TIMED_OUT.to_string()),
        _ = stop.stopped() => Err(STOPPED.to_string()),
    };
    if let Some(following) = following {
        following.finish().await;
    }
    let findings = match pushing {
        Some(pushing) => pushing.finish().await,
        None => Vec::new(),
    };
    let status = match waited {
        Ok(status) => status.map_err(|e| format!("Claude Code stopped unexpectedly: {e}"))?,
        Err(why) => {
            let _ = child.kill().await;
            // What the killed run left in its log still says what it spent.
            let stdout = fs::read_to_string(work.join(&log_name)).unwrap_or_default();
            if phase.is_some() {
                append_to_log(work, &stdout);
            }
            let end = if why == TIMED_OUT { Ok(AgentEnd::TimedOut(limit.as_secs() / 60)) } else { Err(why) };
            return Ok(AgentRun { end, result: last_result(&stdout), stdout, findings });
        }
    };
    let stdout = fs::read_to_string(work.join(&log_name)).unwrap_or_default();
    if phase.is_some() {
        append_to_log(work, &stdout);
    }
    let end = match agent_end(status.success(), &stdout, job.skill == "full") {
        Ok(end) => Ok(end),
        Err(()) => {
            let stderr = fs::read_to_string(work.join(&err_name)).unwrap_or_default();
            let code = status.code().unwrap_or(-1);
            // The agent's own sentence leads, so the person reads why it stopped; the end of the
            // raw output follows for support. Without a sentence the raw tails are all there is.
            let said = match agent_words(&stdout) {
                Some(words) => format!(
                    "claude exited {code}: {words}\n\nThe end of the agent's output:\n{} {}",
                    tail(stderr.trim(), 500),
                    tail(stdout.trim(), 600)
                ),
                None => format!("claude exited {code}: {} {}", tail(stderr.trim(), 1500), tail(stdout.trim(), 1500)),
            };
            Err(match phase {
                Some(phase) => format!("{} failed: {said}", capitalized(&run_label(phase))),
                None => said,
            })
        }
    };
    Ok(AgentRun { end, result: last_result(&stdout), stdout, findings })
}

// What the agent itself said when it ended, from the `result` of its final JSON object: a refusal such as
// "You've hit your 5-hour limit" is only there, never in stderr. Cut to a length a person can read.
pub(super) fn agent_words(log: &str) -> Option<String> {
    let words = last_result(log)?["result"].as_str()?.trim().to_string();
    if words.is_empty() {
        return None;
    }
    Some(words.chars().take(400).collect())
}

// The agent's final JSON result: the log is one object, or has stray lines before it.
// A line the run was cut off in the middle of does not parse and is passed over; so is any object
// that is not a result, whatever text it holds.
pub(super) fn last_result(log: &str) -> Option<serde_json::Value> {
    let log = log.trim();
    let whole = serde_json::from_str::<serde_json::Value>(log).ok();
    let lines =
        log.lines().rev().filter(|line| line.starts_with('{')).filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok());
    whole.into_iter().chain(lines).find(|object| object["type"] == "result")
}

// -----
// How the agent ended. It ran out of its budget when its own JSON result says so, whatever exit
// code `claude` gives; only a full job has that path, because only a full job has a cap of its own
// kind. Anything else that is not a clean exit is a failure (Err), for the caller to describe.
// -----
#[derive(Debug, PartialEq)]
pub(super) enum AgentEnd {
    Finished,
    CapReached,
    TimedOut(u64),
}

pub(super) fn agent_end(success: bool, log: &str, full: bool) -> Result<AgentEnd, ()> {
    if full && last_result(log).is_some_and(|result| result["subtype"] == "error_max_budget_usd") {
        return Ok(AgentEnd::CapReached);
    }
    if success {
        Ok(AgentEnd::Finished)
    } else {
        Err(())
    }
}
