use super::agent::run_agent;
use super::candidates::HUNT_NOTE;
use super::check::{check_phase, CheckPhase};
use super::checks::{check_after, take_rejected, CheckFailure};
use super::control::{Event, OnEvent, Stop};
use super::files::{append_to_log, collect, Report};
use super::job::Job;
use super::limits::{ONE_AGENT_TOOLS, SUB_AGENT_TOOLS};
use super::partial::partial_scan;
use super::report::write_report;
use super::reruns::{hunt_again, repair, verify_again};
use super::resume::{restart_prompt, restore_checkpoint, write_checkpoint, Resume};
use super::route_map::route_note;
use super::spend::{budget_for, money, phase_cap_message, settle_told, Spent};
use super::tools::Tools;
use crate::hunt_packs::write_hunt_packs;
use crate::repo_index::write_repo_index;
use crate::routes::write_route_list;
use crate::trace;
use std::path::Path;
use std::time::Duration;

// The four Phases in order, each with the time slot the cloud gives it, in minutes: 90 in all. The
// clone, the validators and the repair run are outside these 90 minutes.
pub(super) const PHASES: [(&str, u64); 4] = [("recon", 10), ("hunt", 45), ("check", 25), ("report", 10)];
// What a minute of a Phase's slot is. A test shortens it to outrun a Phase without waiting.
pub(super) const MINUTE: Duration = Duration::from_secs(60);
pub(super) fn phase_minute() -> Duration {
    #[cfg(debug_assertions)]
    if let Some(millis) = std::env::var("ELISE_PHASE_MINUTE_MS").ok().and_then(|text| text.parse().ok()) {
        return Duration::from_millis(millis);
    }
    MINUTE
}
// The Phase after which the validators run.
pub(super) const VALIDATED_AFTER: &str = "check";
const REPORTED_BY_CODE: &str = "report";
// The one repair run a failed validation may start, and its time slot in minutes. Like the clone and
// the validators it is outside the 90 minutes of the Phases.
pub(super) const REPAIR: &str = "repair";
pub(super) const REPAIR_MINUTES: u64 = 5;
pub(super) const REHUNT: &str = "hunt-again";
pub(super) const REVERIFY: &str = "check-again";

// -----
// The four Phases, one run of the agent each, in order, on the prompt the engine built for it. They
// spend one pool: the cap, less what the Phases before reported in their own results. A Runner has no
// server meter and the agent is told nothing about money, so the limit alone stops it, and what it
// had not reached is never recorded in its ledger. A Phase with no money left does not start, and a
// Phase the limit or its time slot stops ends the Scan as a Partial Scan (`partial_scan`) when there
// is a ledger to send, as a failed one when there is not.
// The validators run after the check Phase, and when they report errors about the agent's files the
// agent gets one repair run (`repair`); a failure of the environment ends the Scan without one.
// The files of the Phases that ended stay in the work folder when a later one fails.
// -----
pub(super) async fn run_phases(
    tools: &Tools,
    job: &Job,
    work: &Path,
    resume: Option<&Resume>,
    minute: Duration,
    on_event: OnEvent<'_>,
    stop: &Stop,
) -> Result<Report, String> {
    let names: Vec<&str> = job.phase_prompts.iter().map(|p| p.phase.as_str()).collect();
    if names != PHASES.map(|(phase, _)| phase) {
        return Err(format!(
            "The job's Phases ({}) are not the four this runner runs: recon, hunt, check and report. Update the Elise Runner app.",
            names.join(", ")
        ));
    }
    let mut spent = Spent::default();
    match resume {
        Some(resume) => {
            spent.before = resume.before_usd;
        }
        None => write_checkpoint(work, job, &[], 0.0),
    }
    let ran = run_each_phase(tools, job, work, resume, &mut spent, minute, on_event, stop).await;
    // The engine reads the last JSON object of the log as the Scan's usage: the sum, a failed Scan's too.
    if let Some(sum) = spent.sum_line() {
        append_to_log(work, &format!("{sum}\n"));
    }
    match ran {
        Ok(()) => collect(work).map_err(|error| format!("The report phase ended. {error}")),
        Err(Halt::Failed(error)) => Err(error),
        Err(Halt::Limit { limit, phase, message }) => partial_scan(tools, job, work, limit, &phase, stop).await.ok_or(message),
    }
}

pub(super) fn tools_of(phase: &str) -> &'static [&'static str] {
    if phase == "hunt" || phase == VALIDATED_AFTER {
        SUB_AGENT_TOOLS
    } else {
        ONE_AGENT_TOOLS
    }
}

pub(super) enum Halt {
    Failed(String),
    Limit { limit: Limit, phase: String, message: String },
}

#[derive(Clone, Copy)]
pub(super) enum Limit {
    Budget { cap: f64 },
    Time { minutes: u64 },
}

impl From<String> for Halt {
    fn from(error: String) -> Self {
        Halt::Failed(error)
    }
}

impl Halt {
    pub(super) fn message(self) -> String {
        match self {
            Halt::Failed(message) | Halt::Limit { message, .. } => message,
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_each_phase(
    tools: &Tools,
    job: &Job,
    work: &Path,
    resume: Option<&Resume>,
    spent: &mut Spent,
    minute: Duration,
    on_event: OnEvent<'_>,
    stop: &Stop,
) -> Result<(), Halt> {
    let cap = budget_for(job);
    let mut done: Vec<String> = resume.map(|resume| resume.done.clone()).unwrap_or_default();
    let mut restarting = resume.is_some();
    if !restarting {
        leave_repo_index(job, work, stop).await;
    }
    for (prompt, (phase, minutes)) in job.phase_prompts.iter().zip(PHASES) {
        if done.iter().any(|finished| finished == phase) {
            continue;
        }
        if job.new_flow && phase == REPORTED_BY_CODE {
            report_in_code(job, work, phase, money(cap - spent.used()), on_event).await?;
            done.push(phase.to_string());
            write_checkpoint(work, job, &done, spent.used());
            continue;
        }
        if job.new_flow && phase == VALIDATED_AFTER {
            if std::mem::take(&mut restarting) {
                restore_checkpoint(work)?;
            }
            let checking = CheckPhase { tools, job, work, minute, minutes, cap, stop, on_event };
            check_phase(checking, spent).await?;
            done.push(phase.to_string());
            write_checkpoint(work, job, &done, spent.used());
            continue;
        }
        let left = money(cap - spent.used());
        if left <= 0.0 {
            return Err(Halt::Limit { limit: Limit::Budget { cap }, phase: phase.to_string(), message: phase_cap_message(phase, cap) });
        }
        let mut prompt = prompt.prompt.clone();
        if phase == "hunt" || phase == VALIDATED_AFTER {
            prompt.push_str(&crate::ledger::update_shape_note());
        }
        if job.new_flow && phase == "hunt" {
            prompt.push_str(HUNT_NOTE);
        }
        if std::mem::take(&mut restarting) {
            prompt = restart_prompt(tools, work, phase, prompt, stop).await?;
            match phase {
                "recon" => leave_repo_index(job, work, stop).await,
                "hunt" => leave_hunt_packs(job, work, stop).await,
                _ => {}
            }
        }
        if phase == "recon" {
            prompt.push_str(route_note(job, work));
        }
        on_event(Event::PhaseStarted { phase: phase.to_string() });
        let run = run_agent(tools, work, job, tools_of(phase), &prompt, left, Some(phase), minute * (minutes as u32), stop).await?;
        settle_told(work, run, spent, phase, phase, cap, on_event)?;
        match check_after(tools, job, work, phase, stop, false).await {
            Ok(()) => {}
            Err(CheckFailure::Content(error)) => repair(tools, job, work, spent, minute, phase, &error, on_event, stop).await?,
            Err(CheckFailure::Environment(error)) => return Err(error.into()),
        }
        if phase == "hunt" {
            hunt_again(tools, job, work, spent, minute, minutes, &prompt, on_event, stop).await?;
        } else if phase == VALIDATED_AFTER {
            verify_again(tools, job, work, spent, minute, minutes, &prompt, on_event, stop).await?;
        } else {
            take_rejected(work);
        }
        done.push(phase.to_string());
        write_checkpoint(work, job, &done, spent.used());
    }
    Ok(())
}

async fn report_in_code(job: &Job, work: &Path, phase: &str, pool_left_usd: f64, on_event: OnEvent<'_>) -> Result<(), String> {
    on_event(Event::PhaseStarted { phase: phase.to_string() });
    let traced = trace::follow(&work.join("agent-report.log"), Some(phase));
    let written = write_report(job, work);
    if let Some(traced) = traced {
        traced.finish().await;
    }
    on_event(Event::PhaseEnded { phase: phase.to_string(), cost_usd: Some(0.0), pool_left_usd: pool_left_usd.max(0.0) });
    written
}

async fn leave_repo_index(job: &Job, work: &Path, stop: &Stop) {
    let (repo, out, scope) = (work.join("repo"), work.join("out"), job.scope_paths.clone());
    let new_flow = job.new_flow;
    walk_apart(stop, move || {
        write_repo_index(&repo, &out, &scope)?;
        if new_flow {
            write_route_list(&repo, &out, &scope)?;
        }
        Ok(())
    })
    .await;
}

pub(super) async fn leave_hunt_packs(job: &Job, work: &Path, stop: &Stop) {
    let (repo, out, scope) = (work.join("repo"), work.join("out"), job.scope_paths.clone());
    walk_apart(stop, move || write_hunt_packs(&repo, &out, &scope)).await;
}

async fn walk_apart(stop: &Stop, walk: impl FnOnce() -> std::io::Result<()> + Send + 'static) {
    let task = tokio::task::spawn_blocking(walk);
    tokio::select! {
        _ = task => {}
        _ = stop.stopped() => {}
    }
}

// The words for a run in an error: a Phase, or the repair run.
pub fn run_label(phase: &str) -> String {
    if phase == REHUNT {
        "the second hunt run".to_string()
    } else if phase == REVERIFY {
        "the second check run".to_string()
    } else if phase == REPAIR {
        "the repair run".to_string()
    } else {
        format!("the {phase} phase")
    }
}

pub(super) fn capitalized(text: &str) -> String {
    let mut chars = text.chars();
    chars.next().map(|first| first.to_uppercase().chain(chars).collect()).unwrap_or_default()
}
