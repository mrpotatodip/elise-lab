use super::super::agent::{Access, AgentOutcome, AgentRun, End, FailureKind, Trace};
use super::super::control::STOPPED;
use super::super::files::tail;
use super::super::tools::{agent_path, start_when_free};
use super::limits::{self, ANSWER_ASK, PASSED_ON};
use super::stream::{answer_of, classify, error_of, events_of, failure_of, said_of, the_model_answered, usage_of};
use super::{check, login, OpenCode};
use crate::trace;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU32, Ordering};
use tokio::process::Command;
use tokio::time::timeout;

static NEXT: AtomicU32 = AtomicU32::new(0);

pub(super) struct Private {
    root: PathBuf,
    home: PathBuf,
    config: PathBuf,
    pub(super) data: PathBuf,
    state: PathBuf,
    pub(super) cache: PathBuf,
}

impl Private {
    pub(super) fn create(parent: &Path, label: &str) -> Result<Private, String> {
        let root = parent.join(format!("opencode-run-{}-{}-{label}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst)));
        let private = Private {
            home: root.join("home"),
            config: root.join("config"),
            data: root.join("data"),
            state: root.join("state"),
            cache: root.join("cache"),
            root,
        };
        for folder in [&private.home, &private.config, &private.data, &private.state, &private.cache] {
            make_private_folder(folder).map_err(|e| format!("Could not make a private folder for opencode: {e}"))?;
        }
        Ok(private)
    }
}

impl Drop for Private {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[cfg(unix)]
fn make_private_folder(folder: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new().recursive(true).mode(0o700).create(folder)
}

#[cfg(not(unix))]
fn make_private_folder(folder: &Path) -> std::io::Result<()> {
    fs::create_dir_all(folder)
}

pub(super) fn opencode_command(program: &Path, private: &Private, cache: &Path, config: &str) -> Command {
    let bin_dir = program.parent().map(Path::to_path_buf).unwrap_or_default();
    let mut command = Command::new(program);
    command
        .env_clear()
        .env("PATH", agent_path(&bin_dir, None))
        .env("HOME", &private.home)
        .env("XDG_CONFIG_HOME", &private.config)
        .env("XDG_DATA_HOME", &private.data)
        .env("XDG_STATE_HOME", &private.state)
        .env("XDG_CACHE_HOME", cache)
        .env("OPENCODE_DISABLE_AUTOUPDATE", "1")
        .env("OPENCODE_DISABLE_SHARE", "1")
        .env("OPENCODE_DISABLE_PROJECT_CONFIG", "1")
        .env("OPENCODE_DISABLE_CLAUDE_CODE", "1")
        .env("OPENCODE_CONFIG_CONTENT", config);
    for name in PASSED_ON {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    command
}

#[derive(Clone, Copy)]
enum Waited {
    Exited { success: bool, code: i32 },
    TimedOut,
    Stopped,
}

#[tracing::instrument(
    name = "agent_run",
    skip_all,
    fields(run = run.name, limit_secs = run.limit.as_secs(), cost_usd = tracing::field::Empty, end = tracing::field::Empty)
)]
pub(super) async fn run(agent: &OpenCode, run: AgentRun<'_>) -> Result<AgentOutcome, String> {
    let ran = run_opencode(agent, run).await;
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

async fn run_opencode(agent: &OpenCode, run: AgentRun<'_>) -> Result<AgentOutcome, String> {
    if run.stop.is_stopped() {
        return Err(STOPPED.to_string());
    }
    let Access::ReadOnly { answer_schema, files } = run.access else {
        return Err("opencode does not edit files in a Scan yet, so this run was not started.".to_string());
    };
    check::unchanged(agent, run.stop).await?;
    let model = limits::with_effort(&agent.model_for(run.model), run.effort);
    let private = Private::create(run.work, run.name)?;
    login::hand_over(limits::provider_of(&model), &private.data)?;
    let cache = agent.cache_in(run.work)?;
    let prompt = format!("{}\n\n{ANSWER_ASK}\n{answer_schema}", run.prompt);
    let repo = run.work.join("repo");
    let place = if repo.is_dir() { repo } else { run.work.to_path_buf() };
    let log_path = run.work.join(format!("{}.log", run.name));
    let err_path = run.work.join(format!("{}.err", run.name));
    let open = |path: &Path| fs::File::create(path).map_err(|e| format!("Could not open the agent log: {e}"));
    let (log, err) = (open(&log_path)?, open(&err_path)?);
    let mut command = opencode_command(agent.program()?, &private, &cache, &limits::config_content(files));
    command
        .args(limits::args(&model, &prompt))
        .current_dir(place)
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(err))
        .kill_on_drop(true);
    let mut child = start_when_free(|| command.spawn()).await.map_err(|e| format!("Could not start opencode: {e}"))?;
    let following = match run.trace {
        Trace::Phase(phase) => trace::follow(phase, Some((&log_path, classify))),
        Trace::InPhase(phase) => trace::follow_within(phase, &log_path, classify),
    };
    let waited = tokio::select! {
        waited = timeout(run.limit, child.wait()) => match waited {
            Ok(Ok(status)) => Ok(Waited::Exited { success: status.success(), code: status.code().unwrap_or(-1) }),
            Ok(Err(e)) => Err(format!("opencode stopped unexpectedly: {e}")),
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
    let stdout = fs::read_to_string(&log_path).unwrap_or_default();
    let stderr = match waited {
        Waited::Exited { .. } => fs::read_to_string(&err_path).unwrap_or_default(),
        _ => String::new(),
    };
    let outcome = outcome_of(waited, run.limit.as_secs() / 60, &model, &stdout, &stderr, log_path);
    Ok(agent.judge(outcome, &model))
}

fn outcome_of(waited: Waited, minutes: u64, model: &str, stdout: &str, stderr: &str, log: PathBuf) -> AgentOutcome {
    let events = events_of(stdout);
    let answer = answer_of(&events);
    let end = match waited {
        Waited::TimedOut => End::TimedOut { minutes },
        Waited::Stopped => End::Stopped,
        Waited::Exited { success, code } => match error_of(&events) {
            Some(error) if !success || answer.is_none() => {
                let kind = failure_of(error);
                let said = said_of(error);
                let said =
                    if kind == FailureKind::UnfitModel { unfit_message(model, &said) } else { format!("opencode exited {code}: {said}") };
                End::Failed { kind, said }
            }
            _ if !success => {
                End::Failed { kind: FailureKind::Other, said: format!("opencode exited {code}: {}", tail(stderr.trim(), 600)) }
            }
            _ if answer.is_some() => End::Done,
            _ => End::NoAnswer,
        },
    };
    let may_have_spent = match waited {
        Waited::Exited { success: false, .. } => the_model_answered(&events),
        _ => true,
    };
    let answer = answer.filter(|_| end == End::Done);
    AgentOutcome { end, answer, usage: usage_of(&events), may_have_spent, log }
}

fn unfit_message(model: &str, said: &str) -> String {
    format!(
        "opencode could not use the model \"{model}\" at {}: {said}. Name a model that provider offers, with its `high` setting. Nothing more was run.",
        limits::provider_of(model)
    )
}
