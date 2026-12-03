use super::phases::PHASES;
use super::spend::cost_of;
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

pub(super) fn record_agent_run(work: &Path, phase: &str, result: &serde_json::Value) {
    let Some(cost_usd) = cost_of(result) else {
        return;
    };
    let tokens = |name: &str| result["usage"][name].as_u64().unwrap_or(0);
    let run = AgentSpend {
        input_tokens: tokens("input_tokens"),
        output_tokens: tokens("output_tokens"),
        cache_read_tokens: tokens("cache_read_input_tokens"),
        cache_write_tokens: tokens("cache_creation_input_tokens"),
        cost_usd,
        turns: result["num_turns"].as_u64(),
        duration_ms: result["duration_ms"].as_u64(),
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
