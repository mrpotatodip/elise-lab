use super::answer::{check_ledger, Refused};
use super::candidates::keep_candidates;
use super::checks::{ledger_values, write_hunter_assignments, CheckFailure, HUNTER_ASSIGNMENTS_FILE};
use super::fixes::agent_text;
use super::hunt_answer::read_hunt_answer;
use super::hunter_prompt::{Hunt, HunterSkill, HUNT_ANSWER};
use super::phases::{leave_hunt_packs, Halt};
use super::runner_phase::{listed, metadata_of, note_gaps, short, write_metadata, write_out, Ids, RunnerPhase, MONEY, NOT_CHECKED};
use super::runs::{AgentRuns, Ask, GaveUp, Turn};
use super::spend::{money, Spent};
use crate::ledger::defer_planned;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};

const HUNT: &str = "hunt";
const HUNTER_MINUTES: u64 = 15;
const SHARE_KEPT_FOR_CHECK: f64 = 0.3;
const LEDGER: &str = "coverage-ledger.json";

pub(super) async fn hunt_phase(phase: RunnerPhase<'_>, spent: &mut Spent) -> Result<(), Halt> {
    let shown = phase.begin(HUNT, spent);
    let ran = hunt(&phase, spent).await;
    phase.end(shown, spent).await;
    ran
}

async fn hunt(phase: &RunnerPhase<'_>, spent: &mut Spent) -> Result<(), Halt> {
    let skill = HunterSkill::read(&phase.tools.skills.join("security-audit"))?;
    let mut runs = phase.runs(HUNT, money(phase.cap * (1.0 - SHARE_KEPT_FOR_CHECK)), HUNTER_MINUTES);
    let mut ids = Ids::unused_in(&ledger_values(phase.work));
    hunt_wave(phase, &skill, &mut runs, &mut ids, spent).await
}

fn groups_of(phase: &RunnerPhase<'_>) -> Vec<Vec<String>> {
    let assignments = agent_text(&phase.work.join("out").join(HUNTER_ASSIGNMENTS_FILE))
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .unwrap_or_default();
    assignments["groups"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|group| listed(group, "coverage_ids").map(str::to_string).collect())
        .collect()
}

pub(super) async fn hunt_wave(
    phase: &RunnerPhase<'_>,
    skill: &HunterSkill,
    runs: &mut AgentRuns<'_>,
    ids: &mut Ids,
    spent: &mut Spent,
) -> Result<(), Halt> {
    let work = phase.work;
    write_hunter_assignments(phase.tools, work, phase.stop).await.map_err(CheckFailure::message)?;
    leave_hunt_packs(phase.job, work, phase.stop).await;
    let mut ledger = ledger_values(work);
    if ledger.is_empty() {
        return Err(Halt::Failed("The hunt phase has no coverage ledger to work from.".to_string()));
    }
    let mut asked: HashMap<String, Vec<(String, String)>> = HashMap::new();
    let mut numbered = 0;
    for (at, group) in groups_of(phase).into_iter().enumerate() {
        let units: Vec<(String, Value)> = group
            .iter()
            .filter_map(|id| ledger.iter().find(|unit| unit["coverage_id"] == id.as_str()))
            .map(|unit| {
                numbered += 1;
                (format!("u{numbered}"), unit.clone())
            })
            .collect();
        let agent_id = ids.take("hunter");
        let prompt = Hunt { skill, job: phase.job, work, agent_id: &agent_id, group: at + 1, units: &units }.prompt();
        let named = units.iter().map(|(short, unit)| (short.clone(), unit["coverage_id"].as_str().unwrap_or_default().to_string()));
        asked.insert(agent_id.clone(), named.collect());
        runs.ask(Ask { key: agent_id, prompt, schema: HUNT_ANSWER });
    }

    while let Some(turn) = runs.next(spent).await? {
        match turn {
            Turn::Answered(reply) => {
                let Some(units) = asked.get(reply.key()) else { continue };
                let hunted = match read_hunt_answer(&work.join("repo"), reply.key(), units, &ledger, &reply.answer) {
                    Ok(hunted) => hunted,
                    Err(why) => {
                        runs.refuse(reply, why);
                        continue;
                    }
                };
                match check_ledger(phase.tools, work, phase.stop, reply.key(), &hunted.ledger).await {
                    Ok(()) => {}
                    Err(Refused::Answer(why)) => {
                        runs.refuse(reply, why);
                        continue;
                    }
                    Err(Refused::Environment(why)) => return Err(Halt::Failed(why)),
                }
                runs.keep(&reply)?;
                keep_candidates(work, hunted.candidates).map_err(Halt::Failed)?;
                ledger = hunted.ledger;
                write_out(work, LEDGER, &Value::Array(ledger.clone()))?;
            }
            Turn::GaveUp { key, why } => {
                let Some(units) = asked.get(&key) else { continue };
                let (gap, reason) = match why {
                    GaveUp::NoMoney => (MONEY, MONEY.to_string()),
                    GaveUp::Unusable(why) => {
                        (NOT_CHECKED, short(&format!("{NOT_CHECKED}: two tries gave no usable answer. The last: {why}")))
                    }
                };
                let lost: Vec<String> = units.iter().map(|(_, id)| id.clone()).collect();
                defer_planned(&mut ledger, &lost, &reason);
                write_out(work, LEDGER, &Value::Array(ledger.clone()))?;
                let mut metadata = metadata_of(work);
                note_gaps(&mut metadata, &BTreeSet::from([gap]), false);
                write_metadata(work, metadata)?;
            }
        }
    }
    Ok(())
}
