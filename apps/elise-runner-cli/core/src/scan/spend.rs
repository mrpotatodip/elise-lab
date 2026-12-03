use super::agent::{AgentEnd, AgentRun};
use super::agent_runs::record_agent_run;
use super::control::{Event, OnEvent};
use super::files::tail;
use super::job::Job;
use super::phases::{capitalized, run_label, Halt, Limit};
use std::path::Path;

// Ceiling on what one scan may spend, whatever the server asks for. It is the same ceiling
// the server holds a Runner scan's spend limit to (RUNNER_MAX_BUDGET_USD in the engine).
pub(super) const BUDGET_CAP_USD: f64 = 50.0;

// What a run of the agent leaves in the pool and whether the Scan may go on: the cost its result
// reports is spent even when the run failed, a run the limit stopped or that reported no usable
// cost ends the Scan. `phase` is a Phase or `repair`.
fn settle(run: AgentRun, spent: &mut Spent, phase: &str, cap: f64) -> Result<(), Halt> {
    if let Some(result) = &run.result {
        spent.add(result);
    }
    let limited = |limit: Limit, message: String| Halt::Limit { limit, phase: phase.to_string(), message };
    match run.end? {
        AgentEnd::CapReached => return Err(limited(Limit::Budget { cap }, phase_cap_message(phase, cap))),
        AgentEnd::TimedOut(minutes) => {
            return Err(limited(Limit::Time { minutes }, timed_out_message(&capitalized(&run_label(phase)), minutes)));
        }
        AgentEnd::Finished => {}
    }
    let name = capitalized(&run_label(phase));
    let Some(result) = &run.result else {
        return Err(format!("{name} ended without reporting its result, so this runner cannot tell what is left of the Budget cap (${cap}). Agent output: {}", tail(run.stdout.trim(), 1500)).into());
    };
    // A cost that is missing or not a number of dollars would leave the pool as it was.
    if cost_of(result).is_none() {
        return Err(format!("{name}'s result has no usable total_cost_usd, so this runner cannot tell what is left of the Budget cap (${cap}) and stopped the audit.").into());
    }
    Ok(())
}

pub(super) fn timed_out_message(who: &str, minutes: u64) -> String {
    format!("{who} ran longer than {minutes} minutes, so this runner stopped it.")
}

#[allow(clippy::too_many_arguments)]
pub(super) fn settle_told(
    work: &Path,
    run: AgentRun,
    spent: &mut Spent,
    phase: &str,
    counts_in: &str,
    cap: f64,
    on_event: OnEvent<'_>,
) -> Result<(), Halt> {
    if let Some(result) = &run.result {
        record_agent_run(work, counts_in, result);
    }
    let cost_usd = run.result.as_ref().and_then(cost_of);
    for record in &run.findings {
        if let Some(fingerprint) = record["fingerprint"].as_str() {
            on_event(Event::Finding {
                fingerprint: fingerprint.to_string(),
                verdict: record["verdict"].as_str().unwrap_or_default().to_string(),
                severity: record["severity"]["overall_severity"].as_str().map(str::to_string),
            });
        }
    }
    let settled = settle(run, spent, phase, cap);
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

// What a result says its run cost, when that is a number the pool can use: finite and not below zero.
pub(super) fn cost_of(result: &serde_json::Value) -> Option<f64> {
    result["total_cost_usd"].as_f64().filter(|cost| cost.is_finite() && *cost >= 0.0)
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
    last: Option<serde_json::Value>,
    pub(super) repaired: bool,
    pub(super) before: f64,
    held: f64,
    pub(super) crashed_out: bool,
}

impl Spent {
    pub(super) fn used(&self) -> f64 {
        self.before + self.cost + self.held
    }

    pub(super) fn hold(&mut self, usd: f64) {
        self.held += usd;
    }

    pub(super) fn add(&mut self, result: &serde_json::Value) {
        let count = |value: &serde_json::Value| value.as_u64().unwrap_or(0);
        self.cost += cost_of(result).unwrap_or(0.0);
        self.turns += count(&result["num_turns"]);
        self.duration_ms += count(&result["duration_ms"]);
        self.input += count(&result["usage"]["input_tokens"]);
        self.output += count(&result["usage"]["output_tokens"]);
        self.cache_read += count(&result["usage"]["cache_read_input_tokens"]);
        self.cache_write += count(&result["usage"]["cache_creation_input_tokens"]);
        self.last = Some(result.clone());
    }

    // The last Phase's own result with the sums in place of its numbers. None when no Phase reported.
    pub(super) fn sum_line(&self) -> Option<String> {
        let mut sum = self.last.clone()?;
        sum["total_cost_usd"] = money(self.cost).into();
        sum["num_turns"] = self.turns.into();
        sum["duration_ms"] = self.duration_ms.into();
        if !sum["usage"].is_object() {
            sum["usage"] = serde_json::json!({});
        }
        sum["usage"]["input_tokens"] = self.input.into();
        sum["usage"]["output_tokens"] = self.output.into();
        sum["usage"]["cache_read_input_tokens"] = self.cache_read.into();
        sum["usage"]["cache_creation_input_tokens"] = self.cache_write.into();
        Some(sum.to_string())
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
