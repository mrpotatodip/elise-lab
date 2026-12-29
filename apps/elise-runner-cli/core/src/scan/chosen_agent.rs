use super::agent::Agent;
use super::claude_code::ClaudeCode;
use super::opencode::{self, OpenCode};
use super::tools::Tools;

#[cfg(debug_assertions)]
pub fn opencode_is_chosen() -> bool {
    std::env::var("ELISE_AGENT").is_ok_and(|name| name == "opencode")
}

#[cfg(not(debug_assertions))]
pub fn opencode_is_chosen() -> bool {
    false
}

#[cfg(debug_assertions)]
fn opencode_model() -> Option<String> {
    std::env::var("ELISE_OPENCODE_MODEL").ok().filter(|model| !model.is_empty())
}

#[cfg(not(debug_assertions))]
fn opencode_model() -> Option<String> {
    None
}

pub(super) fn agent_of(tools: &Tools) -> Box<dyn Agent> {
    if opencode_is_chosen() {
        Box::new(OpenCode::new(opencode_model()))
    } else {
        Box::new(ClaudeCode::new(tools))
    }
}

pub(super) fn running_on(job_model: &str) -> Option<String> {
    opencode_is_chosen().then(|| opencode::running_on(&opencode_model().unwrap_or_else(|| job_model.to_string())))
}

pub(super) fn refuse_opencode_for(job: &str) -> Result<(), String> {
    if opencode_is_chosen() {
        return Err(format!("{job} runs on Claude Code only, and this Runner was told to use opencode. Nothing was run."));
    }
    Ok(())
}

pub fn programs_needed(tools: &Tools) -> Result<(), String> {
    if tools.claude.is_none() && !opencode_is_chosen() {
        return Err("This Runner could not find `claude` (Claude Code) on this computer. Install Claude Code and sign in as the user the Runner runs as, then start the Scan again.".to_string());
    }
    if tools.node.is_none() {
        return Err("This Runner could not find `node` (Node.js) on this computer. A full audit is checked with Node.js: install it from https://nodejs.org, then start the Scan again.".to_string());
    }
    Ok(())
}
