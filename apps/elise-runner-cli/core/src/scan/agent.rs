use super::control::Stop;
use serde::{Deserialize, Serialize};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::time::Duration;

// A job with one prompt (an older engine) is one run of the agent under this limit.
pub(super) const AGENT_TIMEOUT: Duration = Duration::from_secs(40 * 60);

pub(super) type Ran<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

pub(super) trait Agent: Send + Sync {
    fn run<'a>(&'a self, run: AgentRun<'a>) -> Ran<'a, Result<AgentOutcome, String>>;
    fn ready<'a>(&'a self, read_only_runs: bool, stop: &'a Stop) -> Ran<'a, Result<(), NotReady>>;
    fn prepare(&self, work: &Path, skill_dir: &str, read_only_runs: bool) -> Result<(), String>;
}

pub(super) struct NotReady(pub(super) String);

#[derive(Clone, Copy)]
pub(super) enum Access {
    EditWork { sub_agents: bool },
    ReadOnly { answer_schema: &'static str },
}

#[derive(Clone, Copy)]
pub(super) enum Trace<'a> {
    Phase(Option<&'a str>),
    Within,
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
    pub(super) record: serde_json::Value,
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
