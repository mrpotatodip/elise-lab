mod check;
pub(crate) use check::lacking_options;
pub(crate) use run::claude_command;
pub(super) use stream::usage_line as usage_line_of;
mod failure;
mod limits;
mod run;
mod stream;
#[cfg(test)]
mod tests;

use super::agent::{Agent, AgentOutcome, AgentRun, BoxFuture, End, FailureKind, NotReady, Readiness, StoppedBy, Usage};
use super::control::Stop;
use super::model;
use super::tools::Tools;
use std::path::Path;
use std::sync::Mutex;

pub(super) struct ClaudeCode {
    tools: Tools,
    model: Mutex<Option<String>>,
}

impl ClaudeCode {
    pub(super) fn new(tools: &Tools) -> ClaudeCode {
        ClaudeCode { tools: tools.clone(), model: Mutex::new(None) }
    }

    fn model(&self) -> Option<String> {
        self.model.lock().expect("the model is not poisoned").clone()
    }

    fn set_model(&self, model: Option<String>) {
        *self.model.lock().expect("the model is not poisoned") = model;
    }

    async fn run_on_one_model(&self, run: AgentRun<'_>) -> Result<AgentOutcome, String> {
        if let Some(kept) = self.model() {
            return run::run(self, AgentRun { model: &kept, ..run }).await;
        }
        let (work, asked) = (run.work, run.model);
        if model::is_alias(asked) {
            if let Some(resolved) = run::resolved_model(self, &run).await? {
                model::keep(work, &resolved);
                self.set_model(Some(resolved.clone()));
                if let Err(said) = model::check_high(&resolved) {
                    return Ok(run::unfit(&run, said));
                }
                return run::run(self, AgentRun { model: &resolved, ..run }).await;
            }
        }
        let mut outcome = run::run(self, run).await?;
        let log = std::fs::read_to_string(&outcome.log).unwrap_or_default();
        if let Some(reported) = model::to_keep(asked, &log) {
            model::keep(work, &reported);
            if let Err(said) = model::check_high(&reported) {
                outcome.end = End::Failed { kind: FailureKind::UnfitModel, said };
                outcome.answer = None;
            }
            self.set_model(Some(reported));
        }
        Ok(outcome)
    }
}

pub async fn claude_code_ready(tools: &Tools, stop: &Stop) -> Result<(), String> {
    let check = Readiness { answers_in_a_schema: true, check_sign_in: true };
    ClaudeCode::new(tools).ready(check, stop).await.map_err(NotReady::message)
}

impl Agent for ClaudeCode {
    fn run<'a>(&'a self, run: AgentRun<'a>) -> BoxFuture<'a, Result<AgentOutcome, String>> {
        Box::pin(self.run_on_one_model(run))
    }

    fn ready<'a>(&'a self, check: Readiness, stop: &'a Stop) -> BoxFuture<'a, Result<(), NotReady>> {
        Box::pin(check::ready(&self.tools, check, stop))
    }

    fn prepare(&self, work: &Path, skill_dir: &str, read_only_runs: bool) -> Result<(), String> {
        let kept = model::kept(work);
        if let Some(kept) = &kept {
            model::check_high(kept)?;
        }
        self.set_model(kept);
        limits::install_skill(&self.tools.skills, skill_dir, work)?;
        limits::write_agent_settings(work, read_only_runs)
    }

    fn instruction_files(&self) -> &'static [&'static str] {
        &[".claude", "CLAUDE.md", "CLAUDE.local.md", ".mcp.json"]
    }

    fn usage_line(&self, total: &Usage) -> String {
        stream::usage_line(total)
    }

    fn stop_message(&self, phase: &str, why: StoppedBy<'_>, said: &str) -> String {
        match why {
            StoppedBy::SignedOut => failure::account_message(phase, said),
            StoppedBy::LimitReached { resets_at } => failure::limit_message(phase, said, resets_at),
            StoppedBy::Overloaded { times } => failure::outage_message(phase, times, said),
            StoppedBy::KeptCrashing => failure::crashes_message(phase, said),
        }
    }
}
