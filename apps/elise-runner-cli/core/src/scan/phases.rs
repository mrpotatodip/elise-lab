use super::agent::{Access, Agent, AgentOutcome, AgentRun, Trace};
use super::check::check_phase;
use super::checks::{check_after, take_rejected, CheckFailure};
use super::control::{Event, OnEvent, Stop};
use super::early_check::EarlyChecks;
use super::files::{append_to_log, collect, Report, LIVE_FINDINGS_FILE};
use super::hub::Hub;
use super::hunt::hunt_phase;
use super::job::Job;
use super::partial::partial_scan;
use super::recon::recon_phase;
use super::report::write_report;
use super::reruns::{hunt_again, repair, verify_again};
use super::resume::{restart_prompt, restore_checkpoint, write_checkpoint, Resume};
use super::runner_phase::RunnerPhase;
use super::spend::{budget_for, money, phase_cap_message, settle_told, Spent};
use super::tools::Tools;
use crate::hunt_packs::{write_hunt_packs, Groups};
use crate::live;
use crate::repo_index::write_repo_index;
use crate::routes::write_route_list;
use crate::scan_start::EFFORT;
use crate::trace;
use std::path::Path;
use std::time::Duration;
use tracing::Instrument;

// The four Phases in order, each with the time slot the cloud gives it, in minutes: 90 in all. The
// clone, the validators and the repair run are outside these 90 minutes.
pub(super) const PHASES: [(&str, u64); 4] = [("recon", 10), ("hunt", 45), ("check", 25), ("report", 10)];
const EARLY_CHECK_MINUTES: u64 = PHASES[0].1 + PHASES[1].1;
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
// The one repair run a failed validation may start, and its time slot in minutes. Like the clone and
// the validators it is outside the 90 minutes of the Phases.
pub(super) const REPAIR: &str = "repair";
pub(super) const REPAIR_MINUTES: u64 = 5;
pub(super) const REHUNT: &str = "hunt-again";
pub(super) const REVERIFY: &str = "check-again";

// -----
// The four Phases, in order, on one pool: the cap, less what the
// Phases before spent. A Phase the limit or its time slot stops ends
// the Scan as a Partial Scan (`partial_scan`) when there is a ledger
// to send, as a failed one when there is not. In the old flow each
// Phase is one agent run on the engine's prompt, and files that fail
// the validators get one repair run (`repair`). In the new flow the
// Runner starts the Agent runs of each Phase itself.
// -----
pub(super) async fn run_phases(
    place: ScanPlace<'_>,
    resume: Option<&Resume>,
    minute: Duration,
    on_event: OnEvent<'_>,
) -> Result<Report, String> {
    let ScanPlace { tools, job, work, stop, .. } = place;
    let names: Vec<&str> = job.phase_prompts.iter().map(|p| p.phase.as_str()).collect();
    if names != PHASES.map(|(phase, _)| phase) {
        return Err(format!(
            "The job's Phases ({}) are not the four this runner runs: recon, hunt, check and report. Update elise.",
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
    let ran = run_each_phase(place, resume, &mut spent, minute, on_event).await;
    // The engine reads the last JSON object of the log as the Scan's usage: the sum, a failed Scan's too.
    if let Some(total) = spent.total() {
        append_to_log(work, &format!("{}\n", place.agent.usage_line(&total)));
    }
    match ran {
        Ok(()) => collect(work).map_err(|error| format!("The report phase ended. {error}")),
        Err(Halt::Failed(error)) => Err(error),
        Err(Halt::Limit { limit, phase, message }) => partial_scan(tools, job, work, limit, &phase, stop).await.ok_or(message),
    }
}

pub(super) fn access_of(phase: &str) -> Access {
    Access::EditWork { sub_agents: phase == "hunt" || phase == VALIDATED_AFTER }
}

#[derive(Clone, Copy)]
pub(super) struct ScanPlace<'a> {
    pub(super) tools: &'a Tools,
    pub(super) agent: &'a dyn Agent,
    pub(super) job: &'a Job,
    pub(super) work: &'a Path,
    pub(super) stop: &'a Stop,
}

impl<'a> ScanPlace<'a> {
    pub(super) fn agent_run(
        self,
        access: Access,
        prompt: &'a str,
        budget_usd: f64,
        limit: Duration,
        name: &'a str,
        trace: Trace<'a>,
    ) -> AgentRun<'a> {
        let job = self.job;
        let budget_is_a_limit = job.skill == "full";
        AgentRun {
            access,
            prompt,
            budget_usd,
            budget_is_a_limit,
            limit,
            model: &job.model,
            effort: EFFORT,
            work: self.work,
            name,
            trace,
            stop: self.stop,
        }
    }
}

pub(super) async fn phase_run(
    place: ScanPlace<'_>,
    access: Access,
    prompt: &str,
    budget_usd: f64,
    phase: &str,
    limit: Duration,
) -> Result<(AgentOutcome, Vec<serde_json::Value>), String> {
    let log = format!("agent-{phase}");
    edit_run(place, place.agent_run(access, prompt, budget_usd, limit, &log, Trace::Phase(Some(phase)))).await
}

pub(super) async fn edit_run(place: ScanPlace<'_>, run: AgentRun<'_>) -> Result<(AgentOutcome, Vec<serde_json::Value>), String> {
    let pushing = live::follow(&place.work.join("out").join(LIVE_FINDINGS_FILE));
    let ran = place.agent.run(run).await;
    let findings = match pushing {
        Some(pushing) => pushing.finish().await,
        None => Vec::new(),
    };
    Ok((ran?, findings))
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

pub(super) fn phase_cap_halt(phase: &str, cap: f64) -> Halt {
    Halt::Limit { limit: Limit::Budget { cap }, phase: phase.to_string(), message: phase_cap_message(phase, cap) }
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

async fn run_each_phase(
    place: ScanPlace<'_>,
    resume: Option<&Resume>,
    spent: &mut Spent,
    minute: Duration,
    on_event: OnEvent<'_>,
) -> Result<(), Halt> {
    let ScanPlace { tools, agent, job, work, stop } = place;
    let cap = budget_for(job);
    let mut done: Vec<String> = resume.map(|resume| resume.done.clone()).unwrap_or_default();
    let mut restarting = resume.is_some();
    let hub = Hub::new();
    let mut early: Option<EarlyChecks<'_>> = None;
    if !restarting && !job.new_flow {
        leave_repo_index(job, work, stop).await;
    }
    for (prompt, (phase, minutes)) in job.phase_prompts.iter().zip(PHASES) {
        if done.iter().any(|finished| finished == phase) {
            continue;
        }
        if job.new_flow {
            if std::mem::take(&mut restarting) {
                restore_checkpoint(work)?;
            }
            let step = RunnerPhase { tools, agent, job, work, minute, minutes, cap, stop, on_event, hub: &hub };
            let before = spent.used();
            let span = tracing::info_span!("phase", phase, cost_usd = tracing::field::Empty, ok = tracing::field::Empty);
            let spent_before = spent.before;
            let new_early = || EarlyChecks::new(&RunnerPhase { minutes: EARLY_CHECK_MINUTES, ..step }, spent_before);
            let ran = async {
                let ran = match phase {
                    "recon" => {
                        let early = early.get_or_insert_with(new_early);
                        recon_phase(step, spent, early).await
                    }
                    "hunt" => {
                        let early = early.get_or_insert_with(new_early);
                        hunt_phase(step, spent, early).await
                    }
                    VALIDATED_AFTER => check_phase(step, spent).await,
                    _ => report_in_code(job, work, phase, money(cap - spent.used()), on_event).await.map_err(Halt::from),
                };
                let span = tracing::Span::current();
                span.record("cost_usd", money(spent.used() - before));
                span.record("ok", ran.is_ok());
                ran
            }
            .instrument(span)
            .await;
            if phase != "recon" || ran.is_err() {
                spent.absorb(early.take().map(EarlyChecks::into_spent).unwrap_or_default());
            }
            hub.settle();
            ran?;
            done.push(phase.to_string());
            write_checkpoint(work, job, &done, spent.used());
            continue;
        }
        let left = money(cap - spent.used());
        if left <= 0.0 {
            return Err(phase_cap_halt(phase, cap));
        }
        let mut prompt = prompt.prompt.clone();
        if phase == "hunt" || phase == VALIDATED_AFTER {
            prompt.push_str(&crate::ledger::update_shape_note());
        }
        if std::mem::take(&mut restarting) {
            prompt = restart_prompt(tools, work, phase, prompt, stop).await?;
            match phase {
                "recon" => leave_repo_index(job, work, stop).await,
                "hunt" => leave_hunt_packs(job, work, stop).await,
                _ => {}
            }
        }
        on_event(Event::PhaseStarted { phase: phase.to_string() });
        let limit = minute * (minutes as u32);
        let run = phase_run(place, access_of(phase), &prompt, left, phase, limit).await?;
        settle_told(&place, run, spent, phase, phase, cap, on_event)?;
        match check_after(tools, job, work, phase, stop, false).await {
            Ok(()) => {}
            Err(CheckFailure::Content(error)) => repair(place, spent, minute, phase, &error, on_event).await?,
            Err(CheckFailure::Environment(error)) => return Err(error.into()),
        }
        if phase == "hunt" {
            hunt_again(place, spent, minute, minutes, &prompt, on_event).await?;
        } else if phase == VALIDATED_AFTER {
            verify_again(place, spent, minute, minutes, &prompt, on_event).await?;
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
    let traced = trace::follow(Some(phase), None);
    let written = write_report(job, work);
    if let Some(traced) = traced {
        traced.finish().await;
    }
    on_event(Event::PhaseEnded { phase: phase.to_string(), cost_usd: Some(0.0), pool_left_usd: pool_left_usd.max(0.0) });
    written
}

pub(super) async fn leave_repo_index(job: &Job, work: &Path, stop: &Stop) {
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
    let groups = if job.is_diff_scan() { Groups::AsAssigned } else { Groups::SplitWhenTooLong };
    walk_apart(stop, move || write_hunt_packs(&repo, &out, &scope, groups)).await;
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
