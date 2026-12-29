use super::super::agent::NotReady;
use super::super::control::{Stop, STOPPED};
use super::super::tools::start_when_free;
use super::folders::Private;
use super::managed::{self, Managed};
use super::run::opencode_command;
use super::tree::{in_own_group, Tree};
use super::OpenCode;
use std::process::Stdio;
use std::time::Duration;
use tokio::time::timeout;

const TESTED: (u32, u32) = (2, 7);
const TESTED_NAME: &str = "2.7.x";
const NEEDED_OPTIONS: [&str; 4] = ["--standalone", "--archived", "--format", "--model"];
const ASK_TIMEOUT: Duration = Duration::from_secs(30);
const INSTALL: &str = "Install a version this Runner has tested, then start the Scan again. The Runner never updates opencode.";

fn no_managed_policy() -> Result<(), String> {
    match managed::found() {
        Managed::Absent => Ok(()),
        Managed::Present(place) => Err(format!(
            "opencode on this computer has a policy set outside the Runner ({}). Such a policy can change what opencode is allowed to do, so this Runner does not run it. Nothing was run. Ask whoever manages this computer, or use a computer without it.",
            place.display()
        )),
        Managed::Unclear(place, error) => Err(format!(
            "This Runner could not tell whether opencode has a policy set for this computer ({}: {error}), so it does not run it. Nothing was run.",
            place.display()
        )),
    }
}

pub(super) async fn ready(agent: &OpenCode, stop: &Stop) -> Result<(), NotReady> {
    no_managed_policy().map_err(NotReady)?;
    let found = version(agent, stop).await.map_err(NotReady)?;
    if !is_tested(&found) {
        return Err(NotReady(format!(
            "opencode is version {found} and this Runner runs only {TESTED_NAME}, the versions it has tested, because other versions may treat its permissions differently. Nothing was run. {INSTALL}"
        )));
    }
    let help = ask(agent, &["run", "--help"], stop).await?.ok_or_else(|| NotReady(did_not_answer("run --help")))?;
    let listed = defined_options(&help);
    let lacking: Vec<&str> = NEEDED_OPTIONS.iter().copied().filter(|option| !listed.contains(option)).collect();
    if !lacking.is_empty() {
        return Err(NotReady(format!(
            "opencode on this computer has no {} option, so this Runner cannot run it privately. Nothing was run. {INSTALL}",
            lacking.join(", ")
        )));
    }
    agent.keep_version(found);
    Ok(())
}

pub(super) async fn unchanged(agent: &OpenCode, stop: &Stop) -> Result<(), String> {
    let Some(checked) = agent.checked_version() else {
        return Err("opencode was not checked before this run, so nothing was run.".to_string());
    };
    no_managed_policy()?;
    let now = version(agent, stop).await?;
    if now == checked {
        return Ok(());
    }
    Err(format!("opencode changed since this Scan started: it was version {checked} and is now version {now}. Nothing more was run. Start the Scan again."))
}

async fn version(agent: &OpenCode, stop: &Stop) -> Result<String, String> {
    let said = ask(agent, &["--version"], stop).await.map_err(|not_ready| not_ready.message())?;
    let said = said.ok_or_else(|| did_not_answer("--version"))?;
    Ok(said.split_whitespace().last().unwrap_or_default().trim_start_matches('v').to_string())
}

fn is_tested(found: &str) -> bool {
    version_numbers(found) == Some(TESTED)
}

fn version_numbers(text: &str) -> Option<(u32, u32)> {
    let mut parts = text.split(['.', '-']).map(|part| part.parse::<u32>().ok());
    let (major, minor, _patch) = (parts.next()??, parts.next()??, parts.next()??);
    Some((major, minor))
}

fn did_not_answer(command: &str) -> String {
    format!("opencode did not answer `opencode {command}`, so this Runner cannot tell whether it is a version it has tested. Nothing was run. {INSTALL}")
}

fn defined_options(help: &str) -> Vec<&str> {
    help.lines()
        .filter_map(|line| line.strip_prefix("  ").filter(|rest| rest.starts_with('-')))
        .flat_map(|rest| rest.split_whitespace().take_while(|word| word.starts_with('-')))
        .map(|word| word.trim_end_matches(','))
        .collect()
}

async fn ask(agent: &OpenCode, args: &[&str], stop: &Stop) -> Result<Option<String>, NotReady> {
    if stop.is_stopped() {
        return Err(NotReady(STOPPED.to_string()));
    }
    let private = Private::create("check").map_err(NotReady)?;
    let mut command = opencode_command(agent.program().map_err(NotReady)?, &private, "");
    command.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    in_own_group(&mut command);
    let child = start_when_free(|| command.spawn()).await.map_err(|e| NotReady(format!("Could not start opencode: {e}")))?;
    let _tree = Tree::of(&child);
    let answered = tokio::select! {
        answered = timeout(ASK_TIMEOUT, child.wait_with_output()) => answered,
        _ = stop.stopped() => return Err(NotReady(STOPPED.to_string())),
    };
    Ok(match answered {
        Ok(Ok(output)) if output.status.success() => Some(String::from_utf8_lossy(&output.stdout).into_owned()),
        _ => None,
    })
}
