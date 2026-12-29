mod check;
mod folders;
mod limits;
mod login;
mod managed;
mod model_name;
mod run;
mod stream;
#[cfg(test)]
mod tests;
mod tree;

use super::agent::{Agent, AgentOutcome, AgentRun, BoxFuture, End, FailureKind, NotReady, Readiness, StoppedBy, Usage};
use super::chosen_agent::kept_name_of;
use super::claude_code::usage_line_of;
use super::control::Stop;
use super::model;
use model_name::ModelName;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

const UNUSABLE_BEFORE_STOPPING: u32 = 2;

pub(super) fn running_on(model: &str) -> String {
    format!("opencode on {}", ModelName::parse(model).provider())
}

pub(super) struct OpenCode {
    program: Option<PathBuf>,
    model: Mutex<String>,
    chosen_model: Option<String>,
    checked: Mutex<Option<String>>,
    answered: AtomicU32,
    unusable: AtomicU32,
}

impl OpenCode {
    pub(super) fn new(chosen_model: Option<String>) -> OpenCode {
        OpenCode {
            program: located(),
            model: Mutex::new(chosen_model.clone().unwrap_or_default()),
            chosen_model,
            checked: Mutex::new(None),
            answered: AtomicU32::new(0),
            unusable: AtomicU32::new(0),
        }
    }

    fn program(&self) -> Result<&Path, String> {
        self.program.as_deref().ok_or_else(|| "opencode is not installed on this computer, or elise cannot find it. Install it from https://opencode.ai and sign in, then start the Scan again.".to_string())
    }

    fn model_for(&self, asked: &str) -> String {
        let model = self.chosen_model.clone().unwrap_or_else(|| asked.to_string());
        *self.model.lock().expect("the model is not poisoned") = model.clone();
        model
    }

    fn named_model(&self) -> String {
        self.model.lock().expect("the model is not poisoned").clone()
    }

    fn keep_version(&self, version: String) {
        *self.checked.lock().expect("the version is not poisoned") = Some(version);
    }

    fn checked_version(&self) -> Option<String> {
        self.checked.lock().expect("the version is not poisoned").clone()
    }

    fn judge(&self, mut outcome: AgentOutcome, model: &str) -> AgentOutcome {
        match &outcome.end {
            End::Done => {
                self.answered.fetch_add(1, Ordering::SeqCst);
            }
            End::NoAnswer
                if self.answered.load(Ordering::SeqCst) == 0
                    && self.unusable.fetch_add(1, Ordering::SeqCst) + 1 >= UNUSABLE_BEFORE_STOPPING =>
            {
                let said = format!(
                    "opencode with the model \"{model}\" at {} gave no usable answer in its first {UNUSABLE_BEFORE_STOPPING} runs, so the Scan stopped early: this model cannot do the work. Pick another model.",
                    ModelName::parse(model).provider()
                );
                outcome.end = End::Failed { kind: FailureKind::UnfitModel, said };
            }
            _ => {}
        }
        outcome
    }
}

pub(super) fn is_installed() -> bool {
    located().is_some()
}

#[cfg(unix)]
fn located() -> Option<PathBuf> {
    let home = dirs::home_dir();
    let candidates = home.iter().flat_map(|home| [home.join(".opencode/bin/opencode"), home.join(".local/bin/opencode")]);
    crate::find::on_path("opencode").or_else(|| {
        candidates.chain(["/opt/homebrew/bin/opencode", "/usr/local/bin/opencode"].map(PathBuf::from)).find(|path| path.is_file())
    })
}

#[cfg(not(unix))]
fn located() -> Option<PathBuf> {
    crate::find::on_path("opencode")
}

impl Agent for OpenCode {
    fn run<'a>(&'a self, run: AgentRun<'a>) -> BoxFuture<'a, Result<AgentOutcome, String>> {
        Box::pin(run::run(self, run))
    }

    fn ready<'a>(&'a self, _check: Readiness, stop: &'a Stop) -> BoxFuture<'a, Result<(), NotReady>> {
        Box::pin(check::ready(self, stop))
    }

    fn prepare(&self, work: &Path, _skill_dir: &str, _read_only_runs: bool) -> Result<(), String> {
        if let Some(model) = &self.chosen_model {
            model::keep(work, &kept_name_of(ModelName::parse(model).without_effort()));
        }
        Ok(())
    }

    fn instruction_files(&self) -> &'static [&'static str] {
        limits::INSTRUCTION_FILES
    }

    fn running_on(&self) -> Option<String> {
        Some(running_on(&self.named_model()))
    }

    fn usage_line(&self, total: &Usage) -> String {
        usage_line_of(total)
    }

    fn stop_message(&self, phase: &str, why: StoppedBy<'_>, said: &str) -> String {
        let model = self.named_model();
        let provider = ModelName::parse(&model).provider();
        match why {
            StoppedBy::SignedOut => format!("opencode could not use your {provider} login during the {phase} phase, so no more runs were started. {said}. Sign in to {provider} again in opencode. Resume this Scan after that: finished work is kept."),
            StoppedBy::LimitReached { resets_at } => {
                let reset = resets_at.filter(|_| !said.contains("resets")).map(|when| format!(" The limit resets at {when} (UTC).")).unwrap_or_default();
                format!("Usage limit reached at {provider} during the {phase} phase, so no more opencode runs were started. {said}.{reset} Resume this Scan after the limit resets: finished work is kept.")
            }
            StoppedBy::Overloaded { times } => format!("{provider} was overloaded or could not be reached {times} times in a row through opencode during the {phase} phase, so the Scan stopped. The last: {said}. Resume this Scan to continue: finished work is kept."),
            StoppedBy::KeptCrashing => format!("opencode kept crashing during the {phase} phase, in more than one job with no answer between, so the Scan stopped. The last: {said}. Resume this Scan to continue: finished work is kept."),
        }
    }
}
