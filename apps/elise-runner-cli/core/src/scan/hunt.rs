use super::answer::{check_ledger, Refusals, Refused};
use super::candidates::keep_candidates;
use super::checks::{add_more_blocks_to_packs, ledger_values, write_hunter_assignments, CheckFailure, HUNTER_ASSIGNMENTS_FILE};
use super::critic::{deferral, Critic, CriticSkill, Review, CRITIC_ANSWER};
use super::early_check::EarlyChecks;
use super::files::{agent_text, LIVE_FINDINGS_FILE};
use super::first_look;
use super::hunt_answer::{more_code_asked, read_hunt_answer};
use super::hunter_prompt::{pack_fits_prompt, Hunt, HunterSkill, Hunting, HUNT_ANSWER, HUNT_FROM_PROMPT_ANSWER};
use super::phases::{leave_hunt_packs, Halt};
use super::runner_phase::{
    listed, metadata_of, note_gaps, note_refused, note_unused, short, write_metadata, write_out, Ids, RunnerPhase, MONEY, NOT_CHECKED,
    NO_INDEPENDENCE,
};
use super::runs::{AgentRuns, Ask, GaveUp, Turn};
use super::spend::{money, Spent};
use crate::ledger::defer_planned;
use crate::live;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

pub(super) const HUNT: &str = "hunt";
pub(super) const HUNTER_MINUTES: u64 = 15;
pub(super) const SHARE_KEPT_FOR_CHECK: f64 = 0.3;
const LEDGER: &str = "coverage-ledger.json";

pub(super) async fn hunt_phase(phase: RunnerPhase<'_>, spent: &mut Spent, carried: Option<Ids>) -> Result<(), Halt> {
    let shown = phase.begin(HUNT);
    let live_file = phase.work.join("out").join(LIVE_FINDINGS_FILE);
    let pushing = live::follow(&live_file);
    let mut early = EarlyChecks::new(&phase, spent);
    let ran = hunt(&phase, spent, &mut early, carried).await;
    if let Some(pushing) = pushing {
        pushing.finish().await;
    }
    phase.end(shown, spent).await;
    spent.absorb(early.into_spent());
    ran
}

async fn hunt(phase: &RunnerPhase<'_>, spent: &mut Spent, early: &mut EarlyChecks<'_>, carried: Option<Ids>) -> Result<(), Halt> {
    let skill = HunterSkill::read(&phase.tools.skills.join("security-audit"))?;
    let critic = CriticSkill::read(&phase.tools.skills.join("security-audit"))?;
    let mut runs = phase.runs(HUNT, money(phase.cap * (1.0 - SHARE_KEPT_FOR_CHECK)), HUNTER_MINUTES);
    let ledger = ledger_values(phase.work);
    let mut ids = carried.unwrap_or_else(|| Ids::unused_in(&[]));
    ids.reserve_in(&ledger);
    ids.reserve(runs.kept_keys());
    apply_first_look(phase, ledger).await?;
    let mut why_open = HashMap::new();
    let mut earlier_passes = 0;
    loop {
        let wave = hunt_wave(phase, &skill, &mut runs, &mut ids, &why_open, spent, early).await?;
        let deferral = if wave.out_of_money { Some(MONEY) } else { deferral(earlier_passes) };
        why_open = critic_pass(phase, &critic, &mut runs, &mut ids, &wave.uncovered, deferral, spent, early).await?;
        if why_open.is_empty() {
            return early.finish(phase).await;
        }
        earlier_passes += 1;
    }
}

async fn apply_first_look(phase: &RunnerPhase<'_>, mut ledger: Vec<Value>) -> Result<(), Halt> {
    let results = first_look::read(phase.work);
    let mut all = ledger.clone();
    if !first_look::apply(&mut all, &results) {
        return Ok(());
    }
    if ledger_refusal(phase, "first-look", &all).await?.is_none() {
        return write_out(phase.work, LEDGER, &Value::Array(all)).map_err(Halt::Failed);
    }
    let mut unused = Vec::new();
    let mut by_place: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    for result in results {
        by_place.entry(result["surface"].as_str().unwrap_or_default().to_string()).or_default().push(result);
    }
    let mut changed = false;
    for (surface, results) in by_place {
        let mut next = ledger.clone();
        if !first_look::apply(&mut next, &results) {
            continue;
        }
        match ledger_refusal(phase, "first-look", &next).await? {
            None => {
                ledger = next;
                changed = true;
            }
            Some(why) => unused.push(format!("First look: the answers for {surface} were not used. {why}")),
        }
    }
    if changed {
        write_out(phase.work, LEDGER, &Value::Array(ledger))?;
    }
    note_unused(phase.work, &unused).map_err(Halt::Failed)
}

#[allow(clippy::too_many_arguments)]
async fn critic_pass(
    phase: &RunnerPhase<'_>,
    skill: &CriticSkill,
    runs: &mut AgentRuns<'_>,
    ids: &mut Ids,
    uncovered: &[Value],
    deferral: Option<&'static str>,
    spent: &mut Spent,
    early: &mut EarlyChecks<'_>,
) -> Result<HashMap<String, String>, Halt> {
    let work = phase.work;
    let ledger = ledger_values(work);
    let wave = ledger.iter().filter_map(|unit| unit["wave"].as_u64()).max().unwrap_or(1);
    let judged: Vec<Value> =
        ledger.iter().map(|unit| json!([unit["coverage_id"], unit["status"], unit["agent_id"], unit["result_fingerprints"]])).collect();
    let asked = json!({ "kind": "critic", "wave": wave, "ledger": judged });
    let key = runs.kept_key(&asked).unwrap_or_else(|| ids.take("critic"));
    let prompt = Critic { skill, job: phase.job, work, wave, ledger: &ledger, uncovered }.prompt();
    runs.ask(Ask { key: key.clone(), job: asked, prompt, schema: CRITIC_ANSWER, files: true });
    let review = Review { skill, job: phase.job, repo: &work.join("repo"), wave, deferral };
    while let Some(turn) = early.next_turn(phase, runs, spent).await? {
        match turn {
            Turn::Answered(reply) => {
                let reviewed = match review.read(&ledger, &reply.answer, Refusals::new(reply.may_keep_part())) {
                    Ok(reviewed) => reviewed,
                    Err(why) => {
                        runs.refuse(reply, why);
                        continue;
                    }
                };
                if let Some(why) = ledger_refusal(phase, &key, &reviewed.ledger).await? {
                    runs.refuse(reply, why);
                    continue;
                }
                runs.keep(&reply)?;
                write_out(work, LEDGER, &Value::Array(reviewed.ledger))?;
                let mut metadata = metadata_of(work);
                let mut passes = metadata.get("critic_passes").and_then(Value::as_array).cloned().unwrap_or_default();
                passes.push(json!({ "wave": wave, "accepted": reviewed.accepted }));
                metadata.insert("critic_passes".to_string(), passes.into());
                if deferral == Some(MONEY) && reviewed.accepted > 0 {
                    note_gaps(&mut metadata, &BTreeSet::from([MONEY]), false);
                }
                write_metadata(work, metadata)?;
                note_refused(work, reviewed.refused)?;
                return Ok(reviewed.queued);
            }
            Turn::GaveUp { why, .. } => {
                let gap = match why {
                    GaveUp::NoMoney => MONEY,
                    GaveUp::Unusable(_) => NO_INDEPENDENCE,
                };
                note_gap(work, gap)?;
            }
        }
    }
    Ok(HashMap::new())
}

async fn ledger_refusal(phase: &RunnerPhase<'_>, key: &str, ledger: &[Value]) -> Result<Option<String>, Halt> {
    match check_ledger(phase.tools, phase.work, phase.stop, key, ledger).await {
        Ok(()) => Ok(None),
        Err(Refused::Answer(why)) => Ok(Some(why)),
        Err(Refused::Environment(why)) => Err(Halt::Failed(why)),
    }
}

fn note_gap(work: &Path, gap: &'static str) -> Result<(), String> {
    let mut metadata = metadata_of(work);
    note_gaps(&mut metadata, &BTreeSet::from([gap]), false);
    write_metadata(work, metadata)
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
    why_open: &HashMap<String, String>,
    spent: &mut Spent,
    early: &mut EarlyChecks<'_>,
) -> Result<Wave, Halt> {
    let work = phase.work;
    let mut wave = Wave::default();
    write_hunter_assignments(phase.tools, phase.job, work, phase.stop).await.map_err(CheckFailure::message)?;
    leave_hunt_packs(phase.job, work, phase.stop).await;
    add_more_blocks_to_packs(phase.tools, work, phase.stop).await;
    let mut ledger = ledger_values(work);
    if ledger.is_empty() {
        return Err(Halt::Failed("The hunt phase has no coverage ledger to work from.".to_string()));
    }
    let mut hunters = Hunters { phase, skill, why_open, asked: HashMap::new() };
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
        let from_prompt = phase.job.diff_base.is_none() && pack_fits_prompt(work, at + 1);
        let hunting = if from_prompt { Hunting::FromPrompt } else { Hunting::WithFiles { reason: None } };
        hunters.ask(runs, ids, Place { units, group: at + 1, from_prompt }, hunting);
    }

    while let Some(turn) = early.next_turn(phase, runs, spent).await? {
        match turn {
            Turn::Answered(reply) => {
                let Some(place) = hunters.asked.get(reply.key()).cloned() else { continue };
                if let Some(more) = place.from_prompt.then(|| more_code_asked(&reply.answer)).flatten() {
                    match more {
                        Ok(reason) => {
                            runs.keep(&reply)?;
                            let place = Place { from_prompt: false, ..place };
                            hunters.ask(runs, ids, place, Hunting::WithFiles { reason: Some(reason) });
                        }
                        Err(why) => runs.refuse(reply, why),
                    }
                    continue;
                }
                let units = &place.named();
                let refusals = Refusals::new(reply.may_keep_part());
                let hunted = match read_hunt_answer(&work.join("repo"), reply.key(), units, &ledger, &reply.answer, refusals) {
                    Ok(hunted) => hunted,
                    Err(why) => {
                        runs.refuse(reply, why);
                        continue;
                    }
                };
                if let Some(why) = ledger_refusal(phase, reply.key(), &hunted.ledger).await? {
                    runs.refuse(reply, why);
                    continue;
                }
                runs.keep(&reply)?;
                wave.uncovered.extend(hunted.uncovered);
                let found = hunted.candidates.clone();
                keep_candidates(work, hunted.candidates).map_err(Halt::Failed)?;
                ledger = hunted.ledger;
                write_out(work, LEDGER, &Value::Array(ledger.clone()))?;
                early.start(phase, ids, &found, &ledger);
                note_refused(work, hunted.refused)?;
            }
            Turn::GaveUp { key, why } => {
                let Some(place) = hunters.asked.get(&key) else { continue };
                let (gap, reason) = match why {
                    GaveUp::NoMoney => {
                        wave.out_of_money = true;
                        (MONEY, MONEY.to_string())
                    }
                    GaveUp::Unusable(why) => {
                        (NOT_CHECKED, short(&format!("{NOT_CHECKED}: two tries gave no usable answer. The last: {why}")))
                    }
                };
                let lost: Vec<String> = place.named().into_iter().map(|(_, id)| id).collect();
                defer_planned(&mut ledger, &lost, &reason);
                write_out(work, LEDGER, &Value::Array(ledger.clone()))?;
                note_gap(work, gap)?;
            }
        }
    }
    Ok(wave)
}

#[derive(Clone)]
struct Place {
    units: Vec<(String, Value)>,
    group: usize,
    from_prompt: bool,
}

impl Place {
    fn named(&self) -> Vec<(String, String)> {
        let id = |unit: &Value| unit["coverage_id"].as_str().unwrap_or_default().to_string();
        self.units.iter().map(|(short, unit)| (short.clone(), id(unit))).collect()
    }
}

struct Hunters<'a> {
    phase: &'a RunnerPhase<'a>,
    skill: &'a HunterSkill,
    why_open: &'a HashMap<String, String>,
    asked: HashMap<String, Place>,
}

impl Hunters<'_> {
    fn ask(&mut self, runs: &mut AgentRuns<'_>, ids: &mut Ids, place: Place, hunting: Hunting) {
        let hunted: Vec<Value> = place.units.iter().map(|(_, unit)| json!([unit["coverage_id"], unit["wave"]])).collect();
        let mut job = json!({ "kind": "hunter", "units": hunted });
        match &hunting {
            Hunting::FromPrompt => job["from_prompt"] = json!(true),
            Hunting::WithFiles { reason: Some(_) } => job["more_code"] = json!(true),
            Hunting::WithFiles { reason: None } => {}
        }
        let agent_id = runs.kept_key(&job).unwrap_or_else(|| ids.take("hunter"));
        let prompt = Hunt {
            skill: self.skill,
            job: self.phase.job,
            work: self.phase.work,
            agent_id: &agent_id,
            group: place.group,
            units: &place.units,
            why_open: self.why_open,
            hunting: &hunting,
            first_look: None,
        }
        .prompt();
        let (schema, files) = if place.from_prompt { (HUNT_FROM_PROMPT_ANSWER, false) } else { (HUNT_ANSWER, true) };
        self.asked.insert(agent_id.clone(), place);
        runs.ask(Ask { key: agent_id, job, prompt, schema, files });
    }
}

#[derive(Default)]
pub(super) struct Wave {
    out_of_money: bool,
    uncovered: Vec<Value>,
}
