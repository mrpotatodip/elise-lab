use super::super::agent::{Access, AgentOutcome, AgentRun, End, FailureKind, Trace};
use super::super::control::STOPPED;
use super::super::files::{append_to_log, tail};
use super::super::model;
use super::super::tools::{agent_path, start_when_free};
use super::failure::{exited, failure_of, said_of};
use super::limits::{agent_args, model_probe_args, read_only_args, ONE_AGENT_TOOLS, SUB_AGENT_TOOLS};
use super::stream::{agent_end, agent_words, answer_of, last_result, the_model_answered, usage_of, AgentEnd, BUDGET_END, NO_ANSWER_ENDS};
use super::ClaudeCode;
use crate::git_token;
use crate::store::TOKEN_VARIABLE;
use crate::trace;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::time::timeout;

const SHORT_CACHE_VARIABLE: &str = "FORCE_PROMPT_CACHING_5M";
const LONG_CACHE_VARIABLE: &str = "ENABLE_PROMPT_CACHING_1H";
const SCAN_LOG: &str = "agent";

fn is_batch_file(program: &Path) -> bool {
    program.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat"))
}

fn claude_of(claude: Option<&Path>) -> Result<&Path, String> {
    claude.ok_or_else(|| "Claude Code is not installed on this computer, or elise cannot find it. Install it from https://claude.com/claude-code and sign in, then start the scan again.".to_string())
}

pub(crate) fn claude_command(claude: Option<&Path>, node: Option<&Path>) -> Result<Command, String> {
    let claude = claude_of(claude)?;
    let bin_dir = claude.parent().map(Path::to_path_buf).unwrap_or_default();
    let mut command = Command::new(claude);
    command
        .env("PATH", agent_path(&bin_dir, node))
        // The person's own login does the work. A key in the environment would be used instead.
        .env_remove("ANTHROPIC_API_KEY")
        .env_remove("ANTHROPIC_AUTH_TOKEN")
        .env_remove(TOKEN_VARIABLE)
        .env_remove(git_token::VARIABLE)
        .env_remove("CLAUDE_CODE_EFFORT_LEVEL")
        .env("ENABLE_CLAUDEAI_MCP_SERVERS", "false")
        .env("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1");
    Ok(command)
}

fn args_of(run: &AgentRun<'_>) -> Vec<String> {
    match run.access {
        Access::EditWork { sub_agents } => {
            let offered = if sub_agents { SUB_AGENT_TOOLS } else { ONE_AGENT_TOOLS };
            agent_args(run.model, run.effort, offered, run.prompt, run.budget_usd)
        }
        Access::ReadOnly { answer_schema, files } => read_only_args(run.model, run.effort, answer_schema, files, run.budget_usd),
    }
}

const PROBE_TIMEOUT: Duration = Duration::from_secs(30);

pub(super) async fn resolved_model(claude: &ClaudeCode, run: &AgentRun<'_>) -> Result<Option<String>, String> {
    if run.stop.is_stopped() {
        return Err(STOPPED.to_string());
    }
    let mut command = claude_command(claude.tools.claude.as_deref(), claude.tools.node.as_deref())?;
    command
        .args(model_probe_args(run.model, run.effort))
        .current_dir(run.work)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let child = start_when_free(|| command.spawn()).await.map_err(|e| format!("Could not start Claude Code: {e}"))?;
    let answered = tokio::select! {
        answered = timeout(PROBE_TIMEOUT, child.wait_with_output()) => answered,
        _ = run.stop.stopped() => return Err(STOPPED.to_string()),
    };
    let Ok(Ok(output)) = answered else {
        return Ok(None);
    };
    Ok(model::to_keep(run.model, &String::from_utf8_lossy(&output.stdout)))
}

pub(super) fn unfit(run: &AgentRun<'_>, said: String) -> AgentOutcome {
    AgentOutcome {
        end: End::Failed { kind: FailureKind::UnfitModel, said },
        answer: None,
        usage: None,
        may_have_spent: false,
        log: run.work.join(format!("{}.log", run.name)),
    }
}

#[derive(Clone, Copy)]
pub(super) enum Waited {
    Exited { success: bool, code: i32 },
    TimedOut,
    Stopped,
}

// One run of `claude` on one prompt, within its limit. A run with a name of its own adds its output to
// `agent.log`, the Scan's log, which the engine reads the cost from; the single run writes `agent.log`
// itself. `Err` here is a run that did not start; one that outran its limit or failed is `Ok`, so its
// spend counts.
#[tracing::instrument(
    name = "agent_run",
    skip_all,
    fields(run = run.name, budget_usd = run.budget_usd, limit_secs = run.limit.as_secs(), cost_usd = tracing::field::Empty, end = tracing::field::Empty)
)]
pub(super) async fn run(claude: &ClaudeCode, run: AgentRun<'_>) -> Result<AgentOutcome, String> {
    let ran = run_claude(claude, run).await;
    let span = tracing::Span::current();
    match &ran {
        Ok(outcome) => {
            span.record("end", end_code(&outcome.end));
            if let Some(cost) = outcome.usage.as_ref().and_then(|usage| usage.cost_usd) {
                span.record("cost_usd", cost);
            }
        }
        Err(_) => {
            span.record("end", "not_started");
        }
    }
    ran
}

fn end_code(end: &End) -> &'static str {
    match end {
        End::Done => "done",
        End::NoAnswer => "no_answer",
        End::Failed { .. } => "failed",
        End::BudgetSpent => "budget_spent",
        End::TimedOut { .. } => "timed_out",
        End::Stopped => "stopped",
    }
}

async fn run_claude(claude: &ClaudeCode, run: AgentRun<'_>) -> Result<AgentOutcome, String> {
    if run.stop.is_stopped() {
        return Err(STOPPED.to_string());
    }
    let log_path = run.work.join(format!("{}.log", run.name));
    let err_path = run.work.join(format!("{}.err", run.name));
    let open = |path: &Path| fs::File::create(path).map_err(|e| format!("Could not open the agent log: {e}"));
    let mut command = claude_command(claude.tools.claude.as_deref(), claude.tools.node.as_deref())?;
    let (log, err) = (open(&log_path)?, open(&err_path)?);
    let read_only = matches!(run.access, Access::ReadOnly { .. });
    let mut args = args_of(&run);
    let prompt_on_stdin = read_only || is_batch_file(claude_of(claude.tools.claude.as_deref())?);
    if prompt_on_stdin && !read_only {
        args.truncate(args.len() - 2);
    }
    if read_only {
        command.env(SHORT_CACHE_VARIABLE, "1").env_remove(LONG_CACHE_VARIABLE);
    }
    command
        .args(args)
        .current_dir(run.work)
        .stdin(if prompt_on_stdin { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(err))
        .kill_on_drop(true);
    let mut child = start_when_free(|| command.spawn()).await.map_err(|e| format!("Could not start Claude Code: {e}"))?;
    let mut stdin = child.stdin.take();
    if !read_only {
        if let Some(mut stdin) = stdin.take() {
            stdin.write_all(run.prompt.as_bytes()).await.map_err(|e| format!("Could not give Claude Code the prompt: {e}"))?;
        }
    }

    let following = match run.trace {
        Trace::Phase(phase) => trace::follow(phase, Some((&log_path, super::stream::classify))),
        Trace::InPhase(phase) => trace::follow_within(phase, &log_path, super::stream::classify),
    };
    let ran = async {
        if let Some(mut stdin) = stdin {
            let _ = stdin.write_all(run.prompt.as_bytes()).await;
        }
        child.wait().await
    };
    let waited = tokio::select! {
        waited = timeout(run.limit, ran) => match waited {
            Ok(Ok(status)) => Ok(Waited::Exited { success: status.success(), code: status.code().unwrap_or(-1) }),
            Ok(Err(e)) => Err(format!("Claude Code stopped unexpectedly: {e}")),
            Err(_) => Ok(Waited::TimedOut),
        },
        _ = run.stop.stopped() => Ok(Waited::Stopped),
    };
    if !matches!(waited, Ok(Waited::Exited { .. })) {
        let _ = child.kill().await;
    }
    if let Some(following) = following {
        following.finish().await;
    }
    let waited = waited?;
    // What a killed run left in its log still says what it spent.
    let stdout = fs::read_to_string(&log_path).unwrap_or_default();
    if run.name != SCAN_LOG {
        append_to_log(run.work, &stdout);
    }
    let stderr = match waited {
        Waited::Exited { .. } => fs::read_to_string(&err_path).unwrap_or_default(),
        _ => String::new(),
    };
    Ok(outcome_of(run.access, run.budget_is_a_limit, run.limit, waited, &stdout, &stderr, log_path))
}

pub(super) fn outcome_of(
    access: Access,
    budget_is_a_limit: bool,
    limit: Duration,
    waited: Waited,
    stdout: &str,
    stderr: &str,
    log: PathBuf,
) -> AgentOutcome {
    let read_only = matches!(access, Access::ReadOnly { .. });
    let result = last_result(stdout);
    let end = match waited {
        Waited::TimedOut => End::TimedOut { minutes: limit.as_secs() / 60 },
        Waited::Stopped => End::Stopped,
        Waited::Exited { success, code } if read_only => read_only_end(success, code, result.as_ref(), stdout, stderr),
        Waited::Exited { success, code } => edit_end(success, code, budget_is_a_limit, result.as_ref(), stdout, stderr),
    };
    let may_have_spent = match waited {
        Waited::Exited { success: false, .. } => the_model_answered(stdout),
        _ => true,
    };
    let answer = result.as_ref().filter(|_| read_only && end == End::Done).and_then(answer_of);
    AgentOutcome { end, answer, usage: result.as_ref().map(usage_of), may_have_spent, log }
}

fn edit_end(success: bool, code: i32, budget_is_a_limit: bool, result: Option<&Value>, stdout: &str, stderr: &str) -> End {
    match agent_end(success, stdout, budget_is_a_limit) {
        Ok(AgentEnd::Finished) => End::Done,
        Ok(AgentEnd::CapReached) => End::BudgetSpent,
        Err(()) => {
            // The agent's own sentence leads, so the person reads why it stopped; the end of the
            // raw output follows for support. Without a sentence the raw tails are all there is.
            let told = match agent_words(stdout) {
                Some(words) => {
                    format!("{words}\n\nThe end of the agent's output:\n{} {}", tail(stderr.trim(), 500), tail(stdout.trim(), 600))
                }
                None => format!("{} {}", tail(stderr.trim(), 1500), tail(stdout.trim(), 1500)),
            };
            End::Failed { kind: failure_of(result, stdout, stderr), said: exited(code, &told) }
        }
    }
}

fn read_only_end(success: bool, code: i32, result: Option<&Value>, log: &str, errors: &str) -> End {
    let ended = result.and_then(|result| result["subtype"].as_str()).unwrap_or_default();
    if ended == BUDGET_END {
        return End::BudgetSpent;
    }
    if NO_ANSWER_ENDS.contains(&ended) {
        return End::NoAnswer;
    }
    if success && !result.is_some_and(|result| result["is_error"] == true) {
        return End::Done;
    }
    End::Failed { kind: failure_of(result, log, errors), said: said_of(code, result, log, errors) }
}
