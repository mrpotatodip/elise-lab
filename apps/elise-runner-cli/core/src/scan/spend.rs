use super::agent::{agent_note, Agent, AgentOutcome, End, Usage};
use super::agent_runs::record_agent_run;
use super::control::{Event, OnEvent, STOPPED};
use super::files::tail;
use super::job::Job;
use super::phases::{capitalized, run_label, Halt, Limit, ScanPlace};
use std::collections::BTreeMap;
use std::fs;

// Ceiling on what one scan may spend, whatever the server asks for. It is the same ceiling
// the server holds a Runner scan's spend limit to (RUNNER_MAX_BUDGET_USD in the engine).
pub(super) const BUDGET_CAP_USD: f64 = 50.0;

// What a run of the agent leaves in the pool and whether the Scan may go on: the cost its result
// reports is spent even when the run failed, a run the limit stopped or that reported no usable
// cost ends the Scan. `phase` is a Phase or `repair`.
fn settle(outcome: AgentOutcome, spent: &mut Spent, phase: &str, cap: f64, agent: &dyn Agent) -> Result<(), Halt> {
    if let Some(usage) = &outcome.usage {
        spent.add(usage);
    }
    let limited = |limit: Limit, message: String| Halt::Limit { limit, phase: phase.to_string(), message };
    let name = capitalized(&run_label(phase));
    match outcome.end {
        End::Stopped => return Err(STOPPED.to_string().into()),
        End::Failed { said, .. } => return Err(format!("{name} failed: {said}").into()),
        End::BudgetSpent => return Err(limited(Limit::Budget { cap }, phase_cap_message(phase, cap))),
        End::TimedOut { minutes } => return Err(limited(Limit::Time { minutes }, timed_out_message(&name, minutes, agent))),
        End::Done | End::NoAnswer => {}
    }
    let Some(usage) = &outcome.usage else {
        let stdout = fs::read_to_string(&outcome.log).unwrap_or_default();
        return Err(format!("{name} ended without reporting its result, so this runner cannot tell what is left of the Budget cap (${cap}). Agent output: {}", tail(stdout.trim(), 1500)).into());
    };
    // A cost that is missing or not a number of dollars would leave the pool as it was.
    if usage.cost_usd.is_none() {
        return Err(format!("{name}'s result has no usable total_cost_usd, so this runner cannot tell what is left of the Budget cap (${cap}) and stopped the audit.").into());
    }
    Ok(())
}

pub(super) fn timed_out_message(who: &str, minutes: u64, agent: &dyn Agent) -> String {
    format!("{who} ran longer than {minutes} minutes{}, so this runner stopped it.", agent_note(agent))
}

#[allow(clippy::too_many_arguments)]
pub(super) fn settle_told(
    place: &ScanPlace<'_>,
    (outcome, findings): (AgentOutcome, Vec<serde_json::Value>),
    spent: &mut Spent,
    phase: &str,
    counts_in: &str,
    cap: f64,
    on_event: OnEvent<'_>,
) -> Result<(), Halt> {
    record_agent_run(place.work, counts_in, &outcome);
    let cost_usd = outcome.usage.as_ref().and_then(|usage| usage.cost_usd);
    for record in &findings {
        if let Some(fingerprint) = record["fingerprint"].as_str() {
            on_event(Event::Finding {
                fingerprint: fingerprint.to_string(),
                verdict: record["verdict"].as_str().unwrap_or_default().to_string(),
                severity: record["severity"]["overall_severity"].as_str().map(str::to_string),
            });
        }
    }
    let settled = settle(outcome, spent, phase, cap, place.agent);
    on_event(Event::PhaseEnded { phase: phase.to_string(), cost_usd, pool_left_usd: money(cap - spent.used()) });
    settled
}

// Money to the tenth of a thousandth of a cent, so that `18 - 3.94` is `14.06`, not `14.059999999999999`.
pub(super) fn money(usd: f64) -> f64 {
    (usd * 1_000_000.0).round() / 1_000_000.0
}

// The Scan's error when the pool is spent, naming the Phase that did not start or was stopped. The
// engine ends the Scan as failed with this sentence; nothing of the Scan is stored.
pub(super) fn phase_cap_message(phase: &str, cap: f64) -> String {
    format!("The Budget cap was reached (${cap}) during {}, so the audit stopped there and nothing is sent. The work folder holds what the earlier phases wrote. Start the scan again with a profile that has a larger cap, or on a smaller repository.", run_label(phase))
}

// What the Phases that ran have reported in their own results, added up.
#[derive(Default)]
pub(super) struct Spent {
    cost: f64,
    turns: u64,
    duration_ms: u64,
    input: u64,
    output: u64,
    cache_read: u64,
    cache_write: u64,
    reported: bool,
    pub(super) repaired: bool,
    pub(super) before: f64,
    held: f64,
    by_phase: BTreeMap<String, f64>,
    pub(super) crashed_out: bool,
}

impl Spent {
    pub(super) fn used(&self) -> f64 {
        self.before + self.cost + self.held
    }

    pub(super) fn absorb(&mut self, other: Spent) {
        self.cost += other.cost;
        self.turns += other.turns;
        self.duration_ms += other.duration_ms;
        self.input += other.input;
        self.output += other.output;
        self.cache_read += other.cache_read;
        self.cache_write += other.cache_write;
        self.reported |= other.reported;
        self.held += other.held;
        for (phase, cost) in other.by_phase {
            *self.by_phase.entry(phase).or_default() += cost;
        }
    }

    pub(super) fn hold(&mut self, phase: &str, usd: f64) {
        self.held += usd;
        *self.by_phase.entry(phase.to_string()).or_default() += usd;
    }

    pub(super) fn add_in(&mut self, phase: &str, usage: &Usage) {
        self.add(usage);
        *self.by_phase.entry(phase.to_string()).or_default() += usage.cost_usd.unwrap_or(0.0);
    }

    pub(super) fn cost_in(&self, phase: &str) -> f64 {
        money(self.by_phase.get(phase).copied().unwrap_or(0.0))
    }

    pub(super) fn add(&mut self, usage: &Usage) {
        self.cost += usage.cost_usd.unwrap_or(0.0);
        self.turns += usage.turns.unwrap_or(0);
        self.duration_ms += usage.duration_ms.unwrap_or(0);
        self.input += usage.input_tokens;
        self.output += usage.output_tokens;
        self.cache_read += usage.cache_read_tokens;
        self.cache_write += usage.cache_write_tokens;
        self.reported = true;
    }

    pub(super) fn total(&self) -> Option<Usage> {
        self.reported.then_some(Usage {
            cost_usd: Some(self.cost),
            input_tokens: self.input,
            output_tokens: self.output,
            cache_read_tokens: self.cache_read,
            cache_write_tokens: self.cache_write,
            turns: Some(self.turns),
            duration_ms: Some(self.duration_ms),
        })
    }
}

// The scan's error when the budget ran out before a report was written. It is the whole answer: the
// engine ends the scan as failed with this sentence, and the dashboard shows it.
pub(super) fn cap_reached_message(budget_usd: f64) -> String {
    format!("The Budget cap was reached (${budget_usd}) before the audit wrote its report, so there is nothing to send. Start the scan again with a profile that has a larger cap, or on a smaller repository.")
}

// -----
// What the agent may spend on this scan. A Runner has no meter on the server, so the agent's own
// `--max-budget-usd` is the only stop, as one run with no Phases. A full job takes the lower of
// its profileCapUsd and its maxBudgetUsd (a current Worker sends the Scan's spend limit in both,
// an older one sent the profile's cap and the Runner ceiling), and both are held to this app's
// ceiling; a number that is not positive is left out. A job that does not say full, or an older
// Worker that sends no cap, uses the server's budget alone.
// -----
pub(super) fn budget_for(job: &Job) -> f64 {
    let positive = |value: f64| (value.is_finite() && value > 0.0).then_some(value);
    let cap = if job.skill == "full" { job.profile_cap_usd.and_then(positive) } else { None };
    let asked = [positive(job.max_budget_usd), cap].into_iter().flatten().fold(f64::INFINITY, f64::min);
    budget_of(asked)
}

// The server's budget, held to the ceiling. A value that is not a positive number gets the ceiling.
pub(super) fn budget_of(asked: f64) -> f64 {
    if asked.is_finite() && asked > 0.0 {
        asked.min(BUDGET_CAP_USD)
    } else {
        BUDGET_CAP_USD
    }
}
