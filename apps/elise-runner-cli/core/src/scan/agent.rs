use super::control::Stop;
use serde::{Deserialize, Serialize};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::time::Duration;

// A job with one prompt (an older engine) is one run of the agent under this limit.
pub(super) const AGENT_TIMEOUT: Duration = Duration::from_secs(40 * 60);

pub(super) type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

pub(super) trait Agent: Send + Sync {
    fn run<'a>(&'a self, run: AgentRun<'a>) -> BoxFuture<'a, Result<AgentOutcome, String>>;
    fn ready<'a>(&'a self, check: Readiness, stop: &'a Stop) -> BoxFuture<'a, Result<(), NotReady>>;
    fn prepare(&self, work: &Path, skill_dir: &str, read_only_runs: bool) -> Result<(), String>;
    fn instruction_files(&self) -> &'static [&'static str];
    fn usage_line(&self, total: &Usage) -> String;
    fn stop_message(&self, phase: &str, why: StoppedBy<'_>, said: &str) -> String;

    fn running_on(&self) -> Option<String> {
        None
    }
}

pub(super) fn agent_note(agent: &dyn Agent) -> String {
    agent.running_on().map(|on| format!(" ({on})")).unwrap_or_default()
}

#[derive(Clone, Copy)]
pub(super) struct Readiness {
    pub(super) answers_in_a_schema: bool,
    pub(super) check_sign_in: bool,
}

pub(super) struct NotReady(pub(super) String);

impl NotReady {
    pub(super) fn message(self) -> String {
        self.0
    }
}

#[derive(Clone, Copy)]
pub(super) enum StoppedBy<'a> {
    SignedOut,
    LimitReached { resets_at: Option<&'a str> },
    Overloaded { times: u32 },
    KeptCrashing,
}

#[derive(Clone, Copy)]
pub(super) enum Access {
    EditWork { sub_agents: bool },
    ReadOnly { answer_schema: &'static str, files: bool },
}

#[derive(Clone, Copy)]
pub(super) enum Trace<'a> {
    Phase(Option<&'a str>),
    InPhase(&'a str),
}

pub(super) struct AgentRun<'a> {
    pub(super) access: Access,
    pub(super) prompt: &'a str,
    pub(super) budget_usd: f64,
    pub(super) budget_is_a_limit: bool,
    pub(super) limit: Duration,
    pub(super) model: &'a str,
    pub(super) effort: &'a str,
    pub(super) work: &'a Path,
    pub(super) name: &'a str,
    pub(super) trace: Trace<'a>,
    pub(super) stop: &'a Stop,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub(super) enum FailureKind {
    LimitReached { resets_at: Option<String> },
    Overloaded,
    SignedOut,
    UnfitModel,
    Other,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "end")]
pub(super) enum End {
    Done,
    NoAnswer,
    Failed { kind: FailureKind, said: String },
    BudgetSpent,
    TimedOut { minutes: u64 },
    Stopped,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Usage {
    pub(super) cost_usd: Option<f64>,
    pub(super) input_tokens: u64,
    pub(super) output_tokens: u64,
    pub(super) cache_read_tokens: u64,
    pub(super) cache_write_tokens: u64,
    pub(super) turns: Option<u64>,
    pub(super) duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct AgentOutcome {
    pub(super) end: End,
    pub(super) answer: Option<serde_json::Value>,
    pub(super) usage: Option<Usage>,
    pub(super) may_have_spent: bool,
    pub(super) log: PathBuf,
}

pub(super) const RECORD_END: &str = ".outcome.json";

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct OutcomeRecord {
    pub(super) phase: String,
    pub(super) end: End,
    pub(super) usage: Option<Usage>,
    pub(super) may_have_spent: bool,
}

pub(super) fn record_path(log: &Path) -> PathBuf {
    let name = log.file_stem().unwrap_or_default().to_string_lossy();
    log.with_file_name(format!("{name}{RECORD_END}"))
}

pub(super) fn write_record(outcome: &AgentOutcome, phase: &str) {
    let record = OutcomeRecord {
        phase: phase.to_string(),
        end: outcome.end.clone(),
        usage: outcome.usage.clone(),
        may_have_spent: outcome.may_have_spent,
    };
    if let Ok(text) = serde_json::to_string(&record) {
        let _ = std::fs::write(record_path(&outcome.log), text);
    }
}

pub(super) fn read_record(path: &Path) -> Option<OutcomeRecord> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}
