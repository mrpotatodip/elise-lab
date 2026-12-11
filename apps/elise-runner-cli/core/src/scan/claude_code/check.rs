use super::super::agent::{NotReady, Readiness};
use super::super::control::{Stop, STOPPED};
use super::super::tools::{start_when_free, Tools};
use super::run::claude_command;
use std::process::Stdio;
use std::time::Duration;
use tokio::time::timeout;

const NEEDED_OPTIONS: [&str; 5] = ["--tools", "--strict-mcp-config", "--setting-sources", "--permission-mode", "--no-chrome"];

const NEW_FLOW_OPTIONS: [&str; 1] = ["--json-schema"];

const OLDEST_CLAUDE_THAT_HOLDS_THE_TOOL_LIST: [u32; 3] = [2, 1, 295];

const ASK_TIMEOUT: Duration = Duration::from_secs(30);

const UPDATE: &str =
    "Update it by running `claude update` (an npm install: `npm install -g @anthropic-ai/claude-code@latest`), then start the Scan again.";

const SIGNED_OUT: &str = "`claude` is not signed in. Run `claude auth login` as the user the Runner runs as.";

pub(super) async fn ready(tools: &Tools, check: Readiness, stop: &Stop) -> Result<(), NotReady> {
    if check.check_sign_in {
        match answer(tools, &["auth", "status"], stop).await.map_err(NotReady)? {
            Answer::Said(_) => {}
            Answer::Refused => return Err(NotReady(SIGNED_OUT.to_string())),
            Answer::Silent => return Err(NotReady(did_not_answer("auth status", "whether it is signed in"))),
        }
    }
    usable(tools, check.answers_in_a_schema, stop).await.map_err(NotReady)
}

async fn usable(tools: &Tools, new_flow: bool, stop: &Stop) -> Result<(), String> {
    let said = ask(tools, "--version", stop).await?;
    let found = said.split_whitespace().next().unwrap_or_default();
    let oldest = OLDEST_CLAUDE_THAT_HOLDS_THE_TOOL_LIST.map(|part| part.to_string()).join(".");
    if version_of(found).is_none_or(|version| version < OLDEST_CLAUDE_THAT_HOLDS_THE_TOOL_LIST) {
        return Err(too_old(&format!("it is version \"{found}\" and this Runner needs {oldest} or newer")));
    }
    let help = ask(tools, "--help", stop).await?;
    let more: &[&str] = if new_flow { &NEW_FLOW_OPTIONS } else { &[] };
    let lacking = lacking_from(&help, more);
    if lacking.is_empty() {
        Ok(())
    } else {
        Err(too_old(&format!("it has no {} option", lacking.join(", "))))
    }
}

fn lacking_from(help: &str, more: &[&str]) -> Vec<String> {
    let listed = defined_options(help);
    NEEDED_OPTIONS.iter().chain(more).filter(|option| !listed.contains(option)).map(|option| option.to_string()).collect()
}

pub(crate) async fn lacking_options(tools: &Tools, more: &[&str], stop: &Stop) -> Option<Vec<String>> {
    match answer(tools, &["--help"], stop).await {
        Ok(Answer::Said(help)) => Some(lacking_from(&help, more)),
        _ => None,
    }
}

fn too_old(why: &str) -> String {
    format!("Claude Code on this computer is too old to limit what the agent may use: {why}. Nothing was run. {UPDATE}")
}

fn version_of(text: &str) -> Option<[u32; 3]> {
    let mut parts = text.split(['.', '-']).map(|part| part.parse().ok());
    Some([parts.next()??, parts.next()??, parts.next()??])
}

fn defined_options(help: &str) -> Vec<&str> {
    help.lines()
        .filter_map(|line| line.strip_prefix("  ").filter(|rest| rest.starts_with('-')))
        .flat_map(|rest| rest.split_whitespace().take_while(|word| word.starts_with('-')))
        .map(|word| word.trim_end_matches(','))
        .collect()
}

async fn ask(tools: &Tools, flag: &str, stop: &Stop) -> Result<String, String> {
    match answer(tools, &[flag], stop).await? {
        Answer::Said(said) => Ok(said),
        Answer::Refused | Answer::Silent => Err(did_not_answer(flag, "that it can limit what the agent may use")),
    }
}

fn did_not_answer(command: &str, unknown: &str) -> String {
    format!("Claude Code did not answer `claude {command}`, so this Runner cannot tell {unknown}. Nothing was run. {UPDATE}")
}

enum Answer {
    Said(String),
    Refused,
    Silent,
}

async fn answer(tools: &Tools, args: &[&str], stop: &Stop) -> Result<Answer, String> {
    if stop.is_stopped() {
        return Err(STOPPED.to_string());
    }
    let mut command = claude_command(tools.claude.as_deref(), tools.node.as_deref())?;
    command.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let child = start_when_free(|| command.spawn()).await.map_err(|e| format!("Could not start Claude Code: {e}"))?;
    let answered = tokio::select! {
        answered = timeout(ASK_TIMEOUT, child.wait_with_output()) => answered,
        _ = stop.stopped() => return Err(STOPPED.to_string()),
    };
    match answered {
        Ok(Ok(output)) if output.status.success() => Ok(Answer::Said(String::from_utf8_lossy(&output.stdout).into_owned())),
        Ok(Ok(_)) => Ok(Answer::Refused),
        _ => Ok(Answer::Silent),
    }
}
