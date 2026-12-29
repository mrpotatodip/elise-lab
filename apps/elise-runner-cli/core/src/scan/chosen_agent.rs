use super::agent::Agent;
use super::claude_code::ClaudeCode;
use super::opencode::OpenCode;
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
        Box::new(OpenCode::new(tools, opencode_model()))
    } else {
        Box::new(ClaudeCode::new(tools))
    }
}
