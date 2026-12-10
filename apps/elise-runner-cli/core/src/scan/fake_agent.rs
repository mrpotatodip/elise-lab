use super::agent::{Access, Agent, AgentOutcome, AgentRun, BoxFuture, NotReady, Readiness, StoppedBy, Usage};
use super::control::{Stop, STOPPED};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

type Script = Box<dyn Fn(&AgentRun<'_>) -> AgentOutcome + Send + Sync>;

#[derive(Clone)]
pub(super) struct Asked {
    pub(super) access: Access,
    pub(super) prompt: String,
    pub(super) budget_usd: f64,
    pub(super) limit: Duration,
    pub(super) name: String,
}

pub(super) struct FakeAgent {
    script: Script,
    asked: Mutex<Vec<Asked>>,
}

impl FakeAgent {
    pub(super) fn new(script: impl Fn(&AgentRun<'_>) -> AgentOutcome + Send + Sync + 'static) -> FakeAgent {
        FakeAgent { script: Box::new(script), asked: Mutex::new(Vec::new()) }
    }

    pub(super) fn asked(&self) -> Vec<Asked> {
        self.asked.lock().unwrap().clone()
    }

    pub(super) fn forget(&self) {
        self.asked.lock().unwrap().clear();
    }
}

impl Agent for FakeAgent {
    fn run<'a>(&'a self, run: AgentRun<'a>) -> BoxFuture<'a, Result<AgentOutcome, String>> {
        Box::pin(async move {
            if run.stop.is_stopped() {
                return Err(STOPPED.to_string());
            }
            self.asked.lock().unwrap().push(Asked {
                access: run.access,
                prompt: run.prompt.to_string(),
                budget_usd: run.budget_usd,
                limit: run.limit,
                name: run.name.to_string(),
            });
            Ok((self.script)(&run))
        })
    }

    fn ready<'a>(&'a self, _check: Readiness, _stop: &'a Stop) -> BoxFuture<'a, Result<(), NotReady>> {
        Box::pin(async { Ok(()) })
    }

    fn prepare(&self, _work: &Path, _skill_dir: &str, _read_only_runs: bool) -> Result<(), String> {
        Ok(())
    }

    fn instruction_files(&self) -> &'static [&'static str] {
        &["AGENT.md", ".agent"]
    }

    fn usage_line(&self, total: &Usage) -> String {
        serde_json::to_string(total).unwrap_or_default()
    }

    fn stop_message(&self, phase: &str, _why: StoppedBy<'_>, said: &str) -> String {
        format!("The fake agent stopped the {phase} phase: {said}")
    }
}
