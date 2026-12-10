mod check;
mod failure;
mod limits;
mod run;
mod stream;

pub use check::check_claude;
pub(super) use failure::{account_message, crashes_message, limit_message, outage_message};
#[cfg(test)]
pub(super) use limits::{agent_args, agent_settings_json, write_agent_settings, AGENT_DENY_RULES, ONE_AGENT_TOOLS, SUB_AGENT_TOOLS};
#[cfg(test)]
pub(super) use stream::{agent_end, cost_of, last_result, AgentEnd};
pub(super) use stream::{logged_cost, summed_result};

use super::agent::{Agent, AgentOutcome, AgentRun, NotReady, Ran};
use super::control::Stop;
use super::tools::Tools;
use std::path::{Path, PathBuf};

pub(super) struct ClaudeCode {
    claude: Option<PathBuf>,
    node: Option<PathBuf>,
    skills: PathBuf,
}

impl ClaudeCode {
    pub(super) fn new(tools: &Tools) -> ClaudeCode {
        ClaudeCode { claude: tools.claude.clone(), node: tools.node.clone(), skills: tools.skills.clone() }
    }
}

impl Agent for ClaudeCode {
    fn run<'a>(&'a self, run: AgentRun<'a>) -> Ran<'a, Result<AgentOutcome, String>> {
        Box::pin(run::run(self, run))
    }

    fn ready<'a>(&'a self, read_only_runs: bool, stop: &'a Stop) -> Ran<'a, Result<(), NotReady>> {
        let tools = Tools { claude: self.claude.clone(), node: self.node.clone(), skills: self.skills.clone() };
        Box::pin(async move { check_claude(&tools, read_only_runs, stop).await.map_err(NotReady) })
    }

    fn prepare(&self, work: &Path, skill_dir: &str, read_only_runs: bool) -> Result<(), String> {
        limits::install_skill(&self.skills, skill_dir, work)?;
        limits::write_agent_settings(work, read_only_runs)
    }
}
