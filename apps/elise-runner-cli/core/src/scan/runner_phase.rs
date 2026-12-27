use super::agent::Agent;
use super::control::{Event, OnEvent, Stop};
use super::files::{agent_text, LIVE_FINDINGS_FILE};
use super::hub::Hub;
use super::job::Job;
use super::phases::ScanPlace;
use super::runs::{AgentRuns, Limits};
use super::spend::{money, Spent};
use super::tools::Tools;
use crate::{live, trace};
use serde_json::{Map, Value};
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::Path;
use std::time::Duration;

pub(super) const MONEY: &str = "money_exhausted";
pub(super) const NOT_CHECKED: &str = "area_not_checked";
pub(super) const NO_INDEPENDENCE: &str = "verification_unavailable";
const TEXT_MAX: usize = 1500;
const METADATA: &str = "run-metadata.json";

#[derive(Clone, Copy)]
pub(super) struct RunnerPhase<'a> {
    pub(super) tools: &'a Tools,
    pub(super) agent: &'a dyn Agent,
    pub(super) job: &'a Job,
    pub(super) work: &'a Path,
    pub(super) minute: Duration,
    pub(super) minutes: u64,
    pub(super) cap: f64,
    pub(super) stop: &'a Stop,
    pub(super) on_event: OnEvent<'a>,
    pub(super) hub: &'a Hub,
}

pub(super) struct Shown {
    name: &'static str,
    pushing: Option<live::Follow>,
    traced: Option<trace::Follow>,
}

impl<'a> RunnerPhase<'a> {
    pub(super) fn runs(&self, phase: &'static str, pool_usd: f64, run_minutes: u64) -> AgentRuns<'a> {
        let limits = Limits { phase, pool_usd, minute: self.minute, run_minutes, phase_minutes: self.minutes };
        AgentRuns::new(
            ScanPlace { tools: self.tools, agent: self.agent, job: self.job, work: self.work, stop: self.stop },
            limits,
            self.hub,
        )
    }

    pub(super) fn begin(&self, name: &'static str) -> Shown {
        (self.on_event)(Event::PhaseStarted { phase: name.to_string() });
        let traced = trace::follow(Some(name), None);
        let pushing = live::follow(&self.work.join("out").join(LIVE_FINDINGS_FILE));
        Shown { name, pushing, traced }
    }

    pub(super) async fn end(&self, shown: Shown, spent: &Spent) {
        if let Some(pushing) = shown.pushing {
            pushing.finish().await;
        }
        if let Some(traced) = shown.traced {
            traced.finish().await;
        }
        (self.on_event)(Event::PhaseEnded {
            phase: shown.name.to_string(),
            cost_usd: Some(spent.cost_in(shown.name)),
            pool_left_usd: money(self.cap - spent.used() - self.hub.spent_apart()).max(0.0),
        });
    }
}

pub(super) fn short(text: &str) -> String {
    let words = text.split_whitespace().collect::<Vec<_>>().join(" ");
    words.chars().filter(|c| !c.is_control()).take(TEXT_MAX).collect::<String>().trim().to_string()
}

pub(super) fn listed<'a>(value: &'a Value, field: &str) -> impl Iterator<Item = &'a str> {
    value[field].as_array().into_iter().flatten().filter_map(Value::as_str)
}

fn agent_ids(ledger: &[Value]) -> BTreeSet<String> {
    let units = ledger.iter().flat_map(|unit| std::iter::once(unit).chain(unit["attempts"].as_array().into_iter().flatten()));
    units
        .flat_map(|unit| {
            let checks = unit["local_checks"].as_array().into_iter().flatten().filter_map(|check| check["agent_id"].as_str());
            unit["agent_id"].as_str().into_iter().chain(checks)
        })
        .map(str::to_string)
        .collect()
}

pub(super) struct Ids {
    taken: BTreeSet<String>,
    next: HashMap<&'static str, u32>,
}

impl Ids {
    pub(super) fn unused_in(ledger: &[Value]) -> Ids {
        Ids { taken: agent_ids(ledger), next: HashMap::new() }
    }

    pub(super) fn reserve<'k>(&mut self, keys: impl Iterator<Item = &'k str>) {
        self.taken.extend(keys.map(str::to_string));
    }

    pub(super) fn take(&mut self, kind: &'static str) -> String {
        loop {
            let number = self.next.entry(kind).or_default();
            *number += 1;
            let id = format!("{kind}-{number}");
            if self.taken.insert(id.clone()) {
                return id;
            }
        }
    }
}

pub(super) fn write_out(work: &Path, name: &str, value: &Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(value).map_err(|e| format!("Could not write {name}: {e}"))?;
    let partial = work.join(format!("{name}.tmp"));
    fs::write(&partial, format!("{text}\n"))
        .and_then(|()| fs::rename(&partial, work.join("out").join(name)))
        .map_err(|e| format!("Could not write {name}: {e}"))
}

pub(super) fn metadata_of(work: &Path) -> Map<String, Value> {
    agent_text(&work.join("out").join(METADATA)).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

pub(super) fn write_metadata(work: &Path, metadata: Map<String, Value>) -> Result<(), String> {
    write_out(work, METADATA, &Value::Object(metadata))
}

pub(super) fn note_refused(work: &Path, items: Vec<String>) -> Result<(), String> {
    if items.is_empty() {
        return Ok(());
    }
    let mut metadata = metadata_of(work);
    let mut refused = metadata.get("refused_items").and_then(Value::as_array).cloned().unwrap_or_default();
    refused.extend(items.iter().map(|item| Value::from(short(item))));
    metadata.insert("refused_items".to_string(), refused.into());
    note_gaps(&mut metadata, &BTreeSet::from([NOT_CHECKED]), false);
    write_metadata(work, metadata)
}

pub(super) fn note_leads_left_out(work: &Path, whys: &[String]) -> Result<(), String> {
    if whys.is_empty() {
        return Ok(());
    }
    let mut metadata = metadata_of(work);
    metadata.insert("leads_left_out".to_string(), whys.iter().map(|why| Value::from(short(why))).collect());
    write_metadata(work, metadata)
}

pub(super) fn note_gaps(metadata: &mut Map<String, Value>, gaps: &BTreeSet<&'static str>, finished: bool) {
    let gap = [MONEY, NOT_CHECKED, NO_INDEPENDENCE].into_iter().find(|gap| gaps.contains(gap));
    let already = metadata.get("run_status").is_some_and(|status| status == "incomplete");
    match gap {
        Some(gap) if !already || gap == MONEY => {
            metadata.insert("run_status".to_string(), "incomplete".into());
            metadata.insert("incomplete_reason".to_string(), gap.into());
        }
        None if !already && finished => {
            metadata.insert("run_status".to_string(), "complete".into());
        }
        _ => {}
    }
}
