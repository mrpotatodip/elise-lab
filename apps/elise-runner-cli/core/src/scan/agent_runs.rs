use super::agent::{write_record, AgentOutcome};
use super::phases::PHASES;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::Path;

pub(super) const AGENT_RUNS_FILE: &str = "agent-runs.jsonl";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct AgentSpend {
    input_tokens: u64,
    output_tokens: u64,
    cache_read_tokens: u64,
    cache_write_tokens: u64,
    cost_usd: f64,
    turns: Option<u64>,
    duration_ms: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PhaseRuns {
    phase: &'static str,
    agent_runs: Vec<AgentSpend>,
}

#[derive(Serialize, Deserialize)]
struct Line {
    phase: String,
    run: AgentSpend,
}

pub(super) fn record_agent_run(work: &Path, phase: &str, outcome: &AgentOutcome) {
    write_record(outcome, phase);
    let Some(usage) = &outcome.usage else {
        return;
    };
    let Some(cost_usd) = usage.cost_usd else {
        return;
    };
    let run = AgentSpend {
        input_tokens: usage.input_tokens,
        output_tokens: usage.output_tokens,
        cache_read_tokens: usage.cache_read_tokens,
        cache_write_tokens: usage.cache_write_tokens,
        cost_usd,
        turns: usage.turns,
        duration_ms: usage.duration_ms,
    };
    let Ok(mut line) = serde_json::to_string(&Line { phase: phase.to_string(), run }) else {
        return;
    };
    line.push('\n');
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(work.join(AGENT_RUNS_FILE)) {
        let _ = file.write_all(line.as_bytes());
    }
}

pub(super) fn agent_runs_by_phase(work: &Path) -> Vec<PhaseRuns> {
    let text = fs::read_to_string(work.join(AGENT_RUNS_FILE)).unwrap_or_default();
    let mut lines: Vec<Line> = text.lines().filter_map(|line| serde_json::from_str(line).ok()).collect();
    PHASES
        .iter()
        .filter_map(|(phase, _)| {
            let (own, rest): (Vec<Line>, Vec<Line>) = std::mem::take(&mut lines).into_iter().partition(|line| line.phase == *phase);
            lines = rest;
            (!own.is_empty()).then(|| PhaseRuns { phase, agent_runs: own.into_iter().map(|line| line.run).collect() })
        })
        .collect()
}
