use super::agent::Agent;
use super::claude_code::ClaudeCode;
use super::model;
use super::opencode::{self, OpenCode};
use super::tools::Tools;

const OPENCODE_PREFIX: &str = "opencode:";
const NO_CLAUDE: &str = "This Runner could not find `claude` (Claude Code) on this computer. Install Claude Code and sign in as the user the Runner runs as, then start the Scan again.";

pub(super) fn opencode_model(model: &str) -> Option<&str> {
    model.strip_prefix(OPENCODE_PREFIX)
}

pub(super) fn kept_name_of(opencode_model: &str) -> String {
    format!("{OPENCODE_PREFIX}{opencode_model}")
}

pub(super) fn can_run(model: &str, tools: &Tools) -> Result<(), String> {
    match opencode_model(model) {
        Some(named) if named.split_once('/').is_some_and(|(provider, name)| !provider.is_empty() && !name.is_empty()) => Ok(()),
        Some(_) => Err(format!(
            "Name an opencode model as `{OPENCODE_PREFIX}provider/model`, with a name `opencode models` lists. Nothing was run."
        )),
        None => needs_claude(tools).and_then(|()| model::check_high(model)),
    }
}

pub(super) fn needs_claude(tools: &Tools) -> Result<(), String> {
    match tools.claude {
        Some(_) => Ok(()),
        None => Err(NO_CLAUDE.to_string()),
    }
}

pub(super) fn agent_of(tools: &Tools, model: &str) -> Box<dyn Agent> {
    match opencode_model(model) {
        Some(named) => Box::new(OpenCode::new(Some(named.to_string()))),
        None => Box::new(ClaudeCode::new(tools)),
    }
}

pub(super) fn running_on(model: &str) -> Option<String> {
    opencode_model(model).map(opencode::running_on)
}

pub(super) fn refuse_opencode_for(job: &str, model: &str) -> Result<(), String> {
    if opencode_model(model).is_some() {
        return Err(format!("{job} runs on Claude Code only, and it was asked to use opencode. Nothing was run."));
    }
    Ok(())
}

pub fn programs_needed(tools: &Tools) -> Result<(), String> {
    if tools.claude.is_none() && !opencode::is_installed() {
        return Err(NO_CLAUDE.to_string());
    }
    if tools.node.is_none() {
        return Err("This Runner could not find `node` (Node.js) on this computer. A full audit is checked with Node.js: install it from https://nodejs.org, then start the Scan again.".to_string());
    }
    Ok(())
}
