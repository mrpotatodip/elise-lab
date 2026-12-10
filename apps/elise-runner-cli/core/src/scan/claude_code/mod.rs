mod check;
mod failure;
mod limits;
mod run;
mod stream;
#[cfg(test)]
mod tests;

pub use check::check_claude;

use super::agent::{Agent, AgentOutcome, AgentRun, BoxFuture, NotReady, StoppedBy, Usage};
use super::control::Stop;
use super::tools::Tools;
use std::path::Path;

pub(super) struct ClaudeCode {
    tools: Tools,
}

impl ClaudeCode {
    pub(super) fn new(tools: &Tools) -> ClaudeCode {
        ClaudeCode { tools: tools.clone() }
    }
}

impl Agent for ClaudeCode {
    fn run<'a>(&'a self, run: AgentRun<'a>) -> BoxFuture<'a, Result<AgentOutcome, String>> {
        Box::pin(run::run(self, run))
    }

    fn ready<'a>(&'a self, answers_in_a_schema: bool, stop: &'a Stop) -> BoxFuture<'a, Result<(), NotReady>> {
        Box::pin(async move { check_claude(&self.tools, answers_in_a_schema, stop).await.map_err(NotReady) })
    }

    fn prepare(&self, work: &Path, skill_dir: &str, read_only_runs: bool) -> Result<(), String> {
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

    fn cost_in_older_log(&self, log: &str) -> Option<f64> {
        stream::logged_cost(log)
    }
}
