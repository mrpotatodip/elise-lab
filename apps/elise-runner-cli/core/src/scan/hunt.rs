use super::answer::{check_ledger, Refusals, Refused};
use super::candidates::{is_kept_in, keep_candidates, kept_so_far};
use super::checks::{add_more_blocks_to_packs, ledger_values, write_hunter_assignments, CheckFailure, HUNTER_ASSIGNMENTS_FILE};
use super::critic::{deferral, Critic, CriticSkill, Review, CRITIC_ANSWER};
use super::early_check::EarlyChecks;
use super::files::agent_text;
use super::hunt_answer::{more_code_asked, read_hunt_answer, Bad, Reading};
use super::hunter_prompt::{pack_fits_prompt, Hunt, HunterSkill, Hunting};
use super::leads::is_pointer;
use super::phases::{leave_hunt_packs, Halt};
use super::runner_phase::{
    listed, metadata_of, note_gaps, note_refused, short, write_metadata, write_out, Ids, RunnerPhase, MONEY, NOT_CHECKED, NO_INDEPENDENCE,
};
use super::runs::{AgentRuns, Ask, GaveUp, Reply, Turn};
use super::spend::{money, Spent};
use crate::ledger::defer_planned;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::path::Path;

pub(super) const HUNT: &str = "hunt";
pub(super) const HUNTER_MINUTES: u64 = 15;
pub(super) const SHARE_KEPT_FOR_CHECK: f64 = 0.3;
const LEDGER: &str = "coverage-ledger.json";

pub(super) async fn hunt_phase(phase: RunnerPhase<'_>, spent: &mut Spent, early: &mut EarlyChecks<'_>) -> Result<(), Halt> {
    let shown = phase.begin(HUNT);
    let ran = hunt(&phase, spent, early).await;
    phase.end(shown, spent).await;
    ran
}

async fn hunt(phase: &RunnerPhase<'_>, spent: &mut Spent, early: &mut EarlyChecks<'_>) -> Result<(), Halt> {
    let skill = HunterSkill::read(&phase.tools.skills.join("security-audit"))?;
    let critic = CriticSkill::read(&phase.tools.skills.join("security-audit"))?;
    let runs = phase.runs(HUNT, money(phase.cap * (1.0 - SHARE_KEPT_FOR_CHECK)), HUNTER_MINUTES);
    let mut ids = Ids::unused_in(&ledger_values(phase.work));
    ids.reserve(runs.kept_keys());
    early.read_saved_leads(phase).await?;
    let mut crew = Crew { phase, runs, ids, spent, early, asked: HashMap::new() };
    let mut why_open = HashMap::new();
    let mut earlier_passes = 0;
    loop {
        let wave = crew.hunt_wave(&skill, &why_open).await?;
        let deferral = if wave.out_of_money { Some(MONEY) } else { deferral(earlier_passes) };
        why_open = crew.critic_pass(&critic, &wave.uncovered, deferral).await?;
        if why_open.is_empty() {
            return crew.early.finish(phase).await;
        }
        earlier_passes += 1;
    }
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

#[derive(Clone)]
struct Place {
    units: Vec<(String, Value)>,
    group: usize,
    hunting: Hunting,
    refused: Option<String>,
}

impl Place {
    fn named(&self) -> Vec<(String, String)> {
        let id = |unit: &Value| unit["coverage_id"].as_str().unwrap_or_default().to_string();
        self.units.iter().map(|(short, unit)| (short.clone(), id(unit))).collect()
    }

    fn again_for(self, bad: &[Bad]) -> Place {
        let whys: Vec<&str> = bad.iter().map(|bad| bad.why.as_str()).collect();
        let refused = Some(short(&whys.join(". ")));
        let units = self.units.into_iter().filter(|(short, _)| bad.iter().any(|bad| bad.id == *short)).collect();
        let hunting = match self.hunting {
            Hunting::WithMoreCode { .. } => Hunting::WithFiles,
            same => same,
        };
        Place { units, refused, hunting, ..self }
    }
}

#[derive(Default)]
struct Wave {
    ledger: Vec<Value>,
    out_of_money: bool,
    uncovered: Vec<Value>,
}

struct Guide<'g> {
    skill: &'g HunterSkill,
    why_open: &'g HashMap<String, String>,
}

struct Crew<'c, 'r, 'e> {
    phase: &'c RunnerPhase<'r>,
    runs: AgentRuns<'r>,
    ids: Ids,
    spent: &'c mut Spent,
    early: &'c mut EarlyChecks<'e>,
    asked: HashMap<String, Place>,
}

impl Crew<'_, '_, '_> {
    async fn hunt_wave(&mut self, skill: &HunterSkill, why_open: &HashMap<String, String>) -> Result<Wave, Halt> {
        let (phase, work) = (self.phase, self.phase.work);
        let guide = Guide { skill, why_open };
        write_hunter_assignments(phase.tools, phase.job, work, phase.stop).await.map_err(CheckFailure::message)?;
        leave_hunt_packs(phase.job, work, phase.stop).await;
        add_more_blocks_to_packs(phase.tools, work, phase.stop).await;
        let mut wave = Wave { ledger: ledger_values(work), ..Wave::default() };
        if wave.ledger.is_empty() {
            return Err(Halt::Failed("The hunt phase has no coverage ledger to work from.".to_string()));
        }
        self.asked.clear();
        let mut numbered = 0;
        for (at, group) in groups_of(phase).into_iter().enumerate() {
            let units: Vec<(String, Value)> = group
                .iter()
                .filter_map(|id| wave.ledger.iter().find(|unit| unit["coverage_id"] == id.as_str()))
                .map(|unit| {
                    numbered += 1;
                    (format!("u{numbered}"), unit.clone())
                })
                .collect();
            let hunting = if phase.job.is_diff_scan() {
                Hunting::ChangedCode
            } else if pack_fits_prompt(work, at + 1) {
                Hunting::FromPrompt
            } else {
                Hunting::WithFiles
            };
            self.ask(&guide, Place { units, group: at + 1, hunting, refused: None });
        }
        while let Some(turn) = self.early.next_turn(phase, &mut self.runs, self.spent).await? {
            match turn {
                Turn::Answered(reply) => self.take(&guide, &mut wave, reply).await?,
                Turn::GaveUp { key, why } => self.lose(&mut wave, &key, why)?,
            }
        }
        Ok(wave)
    }

    fn ask(&mut self, guide: &Guide<'_>, place: Place) {
        let hunted: Vec<Value> = place.units.iter().map(|(_, unit)| json!([unit["coverage_id"], unit["wave"]])).collect();
        let mut job = json!({ "kind": "hunter", "units": hunted });
        if place.refused.is_some() {
            job["again"] = json!(true);
        }
        match place.hunting {
            Hunting::FromPrompt => job["from_prompt"] = json!(true),
            Hunting::WithMoreCode { .. } => job["more_code"] = json!(true),
            Hunting::WithFiles | Hunting::ChangedCode => {}
        }
        let agent_id = self.runs.kept_key(&job).unwrap_or_else(|| self.ids.take("hunter"));
        let prompt = Hunt {
            skill: guide.skill,
            job: self.phase.job,
            work: self.phase.work,
            agent_id: &agent_id,
            group: place.group,
            units: &place.units,
            why_open: guide.why_open,
            hunting: &place.hunting,
            refused: place.refused.as_deref(),
        }
        .prompt();
        let (schema, files) = (place.hunting.schema(), place.hunting.reads_files());
        self.asked.insert(agent_id.clone(), place);
        self.runs.ask(Ask { key: agent_id, job, prompt, schema, files });
    }

    async fn take(&mut self, guide: &Guide<'_>, wave: &mut Wave, reply: Reply) -> Result<(), Halt> {
        let (phase, work) = (self.phase, self.phase.work);
        let Some(place) = self.asked.get(reply.key()).cloned() else { return Ok(()) };
        if let Some(more) = (!place.hunting.reads_files()).then(|| more_code_asked(&reply.answer)).flatten() {
            match more {
                Ok(reason) => {
                    self.runs.keep(&reply)?;
                    self.ask(guide, Place { hunting: Hunting::WithMoreCode { reason }, ..place });
                }
                Err(why) => self.runs.refuse(reply, why),
            }
            return Ok(());
        }
        let writes_records = place.hunting.writes_records();
        let kept = kept_so_far(work);
        let reading = Reading {
            repo: &work.join("repo"),
            owner: reply.key(),
            asked: &place.named(),
            found_before: if writes_records { &[] } else { &kept },
            writes_records,
            last_try: place.refused.is_some() || reply.may_keep_part(),
        };
        let mut hunted = match read_hunt_answer(&reading, &wave.ledger, &reply.answer) {
            Ok(hunted) => hunted,
            Err(why) => {
                self.runs.refuse(reply, why);
                return Ok(());
            }
        };
        if let Some(why) = ledger_refusal(phase, reply.key(), &hunted.ledger).await? {
            self.runs.refuse(reply, why);
            return Ok(());
        }
        self.runs.keep(&reply)?;
        wave.uncovered.extend(hunted.uncovered);
        hunted.candidates.retain(|record| !is_pointer(record) || !is_kept_in(&kept, record));
        keep_candidates(work, hunted.candidates.clone())?;
        wave.ledger = hunted.ledger;
        write_out(work, LEDGER, &json!(wave.ledger))?;
        self.early.start(phase, &hunted.candidates, &wave.ledger);
        note_refused(work, hunted.refused)?;
        if !hunted.again.is_empty() {
            self.ask(guide, place.again_for(&hunted.again));
        }
        Ok(())
    }

    fn lose(&mut self, wave: &mut Wave, key: &str, why: GaveUp) -> Result<(), Halt> {
        let Some(place) = self.asked.get(key) else { return Ok(()) };
        let (gap, reason) = match why {
            GaveUp::NoMoney => {
                wave.out_of_money = true;
                (MONEY, MONEY.to_string())
            }
            GaveUp::Unusable(why) => (NOT_CHECKED, short(&format!("{NOT_CHECKED}: two tries gave no usable answer. The last: {why}"))),
        };
        let lost: Vec<String> = place.named().into_iter().map(|(_, id)| id).collect();
        defer_planned(&mut wave.ledger, &lost, &reason);
        write_out(self.phase.work, LEDGER, &json!(wave.ledger))?;
        note_gap(self.phase.work, gap)?;
        Ok(())
    }

    async fn critic_pass(
        &mut self,
        skill: &CriticSkill,
        uncovered: &[Value],
        deferral: Option<&'static str>,
    ) -> Result<HashMap<String, String>, Halt> {
        let (phase, work) = (self.phase, self.phase.work);
        let ledger = ledger_values(work);
        let wave = ledger.iter().filter_map(|unit| unit["wave"].as_u64()).max().unwrap_or(1);
        let judged: Vec<Value> =
            ledger.iter().map(|unit| json!([unit["coverage_id"], unit["status"], unit["agent_id"], unit["result_fingerprints"]])).collect();
        let asked = json!({ "kind": "critic", "wave": wave, "ledger": judged });
        let key = self.runs.kept_key(&asked).unwrap_or_else(|| self.ids.take("critic"));
        let prompt = Critic { skill, job: phase.job, work, wave, ledger: &ledger, uncovered }.prompt();
        self.runs.ask(Ask { key: key.clone(), job: asked, prompt, schema: CRITIC_ANSWER, files: true });
        self.early.compare_close(phase, &ledger);
        let review = Review { skill, job: phase.job, repo: &work.join("repo"), wave, deferral };
        while let Some(turn) = self.early.next_turn(phase, &mut self.runs, self.spent).await? {
            match turn {
                Turn::Answered(reply) => {
                    let reviewed = match review.read(&ledger, &reply.answer, Refusals::new(reply.may_keep_part())) {
                        Ok(reviewed) => reviewed,
                        Err(why) => {
                            self.runs.refuse(reply, why);
                            continue;
                        }
                    };
                    if let Some(why) = ledger_refusal(phase, &key, &reviewed.ledger).await? {
                        self.runs.refuse(reply, why);
                        continue;
                    }
                    self.runs.keep(&reply)?;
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
}
