use super::answer::{check_record, places_of, Refused};
use super::candidates::candidates;
use super::checker_prompt::{About, Skill, CHECK_ANSWER, FINAL_ANSWER};
use super::checks::{ledger_values, validate_full, CheckFailure};
use super::control::{Event, OnEvent};
use super::critic::is_critic_gap;
use super::files::agent_text;
use super::files::{read_trimmed, LIVE_FINDINGS_FILE};
use super::job::Profile;
use super::merge::merge_close;
use super::open_checks::{look_again, OpenProblems};
use super::phases::{Halt, VALIDATED_AFTER};
use super::runner_phase::{
    listed, metadata_of, note_gaps, short, write_metadata, write_out, Ids, RunnerPhase, MONEY, NOT_CHECKED, NO_INDEPENDENCE,
};
use super::runs::{AgentRuns, Ask, GaveUp, Reply, Turn};
use super::spend::Spent;
use crate::ledger::{apply_check_updates, defer_candidates, Check, Method};
use crate::live;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::io::Write;
use std::path::Path;

const CHECKER_MINUTES: u64 = 8;

#[derive(Clone)]
enum Stage {
    Check,
    Final,
    Tie { replacement: Value },
}

struct Asked {
    fingerprint: String,
    stage: Stage,
}

enum Read {
    Decided(Value),
    Verified,
    Replaced(Value),
}

#[derive(Default)]
struct Findings {
    records: BTreeMap<String, Value>,
    ledger: Vec<Value>,
    final_verifiers: Vec<Value>,
    gaps: BTreeSet<&'static str>,
    unchecked: BTreeSet<String>,
    open: OpenProblems,
    merges: Vec<Value>,
}

pub(super) async fn check_phase(phase: RunnerPhase<'_>, spent: &mut Spent) -> Result<(), Halt> {
    let shown = phase.begin(VALIDATED_AFTER, spent);
    let live_file = phase.work.join("out").join(LIVE_FINDINGS_FILE);
    let _ = fs::remove_file(&live_file);
    let pushing = live::follow(&live_file);
    let ran = check_candidates(&phase, spent).await;
    if let Some(pushing) = pushing {
        pushing.finish().await;
    }
    phase.end(shown, spent).await;
    ran
}

fn is_final(record: &Value) -> bool {
    matches!(record["verdict"].as_str(), Some("confirmed" | "needs_validation"))
}

fn holds(unit: &Value, fingerprint: &str) -> bool {
    unit["agent_id"].is_string() && ["result_fingerprints", "unresolved"].iter().any(|field| listed(unit, field).any(|v| v == fingerprint))
}

fn covers(unit: &Value, field: &str, file: &str) -> bool {
    listed(unit, field).any(|path| file == path || file.strip_prefix(path).is_some_and(|rest| rest.starts_with('/')))
}

fn link(ledger: &mut [Value], fingerprint: &str, candidate: &[Value]) {
    if ledger.iter().any(|unit| holds(unit, fingerprint)) {
        return;
    }
    let files: Vec<&str> = candidate.iter().flat_map(places_of).filter_map(|place| place["file"].as_str()).collect();
    let hunted = |unit: &Value| matches!(unit["status"].as_str(), Some("covered" | "candidate"));
    let held_before = |unit: &Value| {
        unit["attempts"].as_array().into_iter().flatten().any(|attempt| listed(attempt, "result_fingerprints").any(|v| v == fingerprint))
    };
    let found = ledger.iter().position(|unit| hunted(unit) && held_before(unit)).or_else(|| {
        ["reviewed_paths", "starting_paths"]
            .iter()
            .find_map(|field| files.iter().rev().find_map(|file| ledger.iter().position(|unit| hunted(unit) && covers(unit, field, file))))
    });
    if let Some(at) = found {
        name_in(&mut ledger[at], fingerprint);
    }
}

fn name_in(unit: &mut Value, fingerprint: &str) {
    let mut held: Vec<String> = listed(unit, "result_fingerprints").map(str::to_string).collect();
    if !held.iter().any(|known| known == fingerprint) {
        held.push(fingerprint.to_string());
    }
    unit["result_fingerprints"] = json!(held);
    unit["status"] = json!("candidate");
}

fn prior_records(work: &Path, fingerprint: &str) -> Vec<Value> {
    fn find(value: &Value, fingerprint: &str, found: &mut Vec<Value>) {
        match value {
            Value::Object(map) if map.get("fingerprint").and_then(Value::as_str) == Some(fingerprint) => found.push(value.clone()),
            Value::Object(map) => map.values().for_each(|value| find(value, fingerprint, found)),
            Value::Array(list) => list.iter().for_each(|value| find(value, fingerprint, found)),
            _ => {}
        }
    }
    let mut found = Vec::new();
    if let Some(prior) = agent_text(&work.join("prior-findings.json")).and_then(|text| serde_json::from_str(&text).ok()) {
        find(&prior, fingerprint, &mut found);
    }
    found
}

fn changes_the_claim(before: &Value, after: &Value) -> bool {
    let claim = |record: &Value| {
        let steps: Vec<(Value, Value)> =
            record["trace"].as_array().into_iter().flatten().map(|step| (step["kind"].clone(), step["file"].clone())).collect();
        json!([
            record["verdict"],
            record["root_cause"],
            record["claimed_root_cause"],
            steps,
            record["execution"]["payloads"],
            record["execution"]["observed_result"],
            record["severity"]["impact"]["score"],
            record["severity"]["overall_severity"],
        ])
    };
    claim(before) != claim(after)
}

async fn read_answer(phase: &RunnerPhase<'_>, asked: &Asked, reply: &Reply) -> Result<Result<Read, String>, Halt> {
    let answer = &reply.answer;
    let decision = answer["decision"].as_str().unwrap_or_default();
    let replacing = !matches!(asked.stage, Stage::Check);
    if replacing && decision == "verified" {
        return Ok(if answer["fingerprint"].as_str() == Some(asked.fingerprint.as_str()) {
            Ok(Read::Verified)
        } else {
            Err(format!("fingerprint must be {}", asked.fingerprint))
        });
    }
    let known = if replacing { decision == "replace" } else { matches!(decision, "confirmed" | "needs_validation" | "rejected") };
    if !known {
        return Ok(Err(format!("\"{decision}\" is not a decision this run may give")));
    }
    let mut record = answer["record"].clone();
    let Some(fields) = record.as_object_mut() else {
        return Ok(Err("record must be an object".to_string()));
    };
    if !replacing {
        let verdict = fields.entry("verdict").or_insert_with(|| json!(decision));
        if verdict != decision {
            return Ok(Err("the record's verdict must be the decision".to_string()));
        }
    }
    if record["fingerprint"].as_str() != Some(asked.fingerprint.as_str()) {
        return Ok(Err(format!("the record's fingerprint must be {}", asked.fingerprint)));
    }
    match check_record(phase.tools, phase.work, phase.stop, reply.key(), &record).await {
        Ok(()) => Ok(Ok(if replacing { Read::Replaced(record) } else { Read::Decided(record) })),
        Err(Refused::Answer(why)) => Ok(Err(why)),
        Err(Refused::Environment(why)) => Err(Halt::Failed(why)),
    }
}

impl Findings {
    fn write(&self, work: &Path) -> Result<(), String> {
        write_out(work, "findings.json", &Value::Array(self.records.values().cloned().collect()))?;
        write_out(work, "coverage-ledger.json", &Value::Array(self.ledger.clone()))?;
        self.open.write(work, &self.records)
    }

    fn add_check(&mut self, agent_id: &str, record: &Value) {
        let mut paths: Vec<String> = Vec::new();
        for file in places_of(record).filter_map(|place| place["file"].as_str()) {
            if !paths.iter().any(|known| known == file) {
                paths.push(file.to_string());
            }
        }
        let verdict = record["verdict"].as_str().unwrap_or_default();
        let found = [&record["execution"]["observed_result"], &record["reason"], &record["blockers"][0]]
            .into_iter()
            .find_map(Value::as_str)
            .unwrap_or_default();
        let check = Check {
            agent_id: agent_id.to_string(),
            reviewed_paths: paths,
            invariant: short(record["intended_behavior"].as_str().or(record["title"].as_str()).unwrap_or_default()),
            method: Method::Source,
            result: short(&format!("{verdict}: {found}")),
            artifact: None,
        };
        let Some(fingerprint) = record["fingerprint"].as_str() else {
            return;
        };
        let updates = self
            .ledger
            .iter()
            .filter(|unit| holds(unit, fingerprint))
            .map(|unit| json!({ "coverage_id": unit["coverage_id"], "local_checks": [check] }))
            .collect();
        apply_check_updates(&mut self.ledger, updates);
    }

    fn settle_units(&mut self, fingerprint: &str, kept: bool) {
        for unit in self.ledger.iter_mut().filter(|unit| holds(unit, fingerprint)) {
            if kept {
                name_in(unit, fingerprint);
                continue;
            }
            let left: Vec<String> = listed(unit, "result_fingerprints").filter(|held| *held != fingerprint).map(str::to_string).collect();
            if left.is_empty() && unit["status"] == "candidate" {
                let gaps: Vec<String> = listed(unit, "unresolved").filter(|why| is_critic_gap(why)).map(str::to_string).collect();
                unit["status"] = json!(if gaps.is_empty() { "covered" } else { "blocked" });
                unit["unresolved"] = json!(gaps);
            }
            unit["result_fingerprints"] = json!(left);
        }
    }

    fn decide(&mut self, work: &Path, record: Value) -> Result<(), String> {
        let Some(fingerprint) = record["fingerprint"].as_str().map(str::to_string) else {
            return Ok(());
        };
        self.settle_units(&fingerprint, is_final(&record));
        if is_final(&record) {
            let path = work.join("out").join(LIVE_FINDINGS_FILE);
            let _ = fs::OpenOptions::new().create(true).append(true).open(path).and_then(|mut file| writeln!(file, "{record}"));
        }
        self.records.insert(fingerprint, record);
        self.write(work)
    }

    fn note_gap(&mut self, work: &Path, fingerprint: &str, gap: &'static str, what: &str) -> Result<(), String> {
        self.gaps.insert(gap);
        let mut reasons = vec![short(&format!("{gap}: {what}"))];
        if gap == MONEY {
            reasons.insert(0, MONEY.to_string());
        }
        for unit in self.ledger.iter_mut().filter(|unit| holds(unit, fingerprint)) {
            let mut unresolved: Vec<String> = listed(unit, "unresolved").map(str::to_string).collect();
            unresolved.extend(reasons.iter().filter(|why| !unresolved.contains(why)).cloned().collect::<Vec<_>>());
            unit["unresolved"] = json!(unresolved);
        }
        self.write(work)
    }

    fn leave_unchecked(&mut self, work: &Path, fingerprint: &str, gap: &'static str, why: &str) -> Result<(), String> {
        self.unchecked.insert(fingerprint.to_string());
        self.note_gap(work, fingerprint, gap, &format!("candidate {fingerprint} was not checked. {why}"))
    }

    fn dispute(&mut self, work: &Path, fingerprint: &str, gap: &'static str) -> Result<(), String> {
        self.records.remove(fingerprint);
        self.unchecked.insert(fingerprint.to_string());
        let what = format!("the final verifiers did not agree on candidate {fingerprint}, and no further one settled it.");
        self.note_gap(work, fingerprint, gap, &what)
    }

    fn defer_unchecked(&mut self, work: &Path) -> Result<(), String> {
        for unit in self.ledger.iter_mut() {
            let lost = unit["status"] == "candidate"
                && self.unchecked.iter().any(|fingerprint| holds(unit, fingerprint))
                && !listed(unit, "result_fingerprints").any(|held| self.records.contains_key(held));
            let Some(id) = unit["coverage_id"].as_str().filter(|_| lost).map(str::to_string) else {
                continue;
            };
            let mut reasons: Vec<String> = listed(unit, "unresolved")
                .filter(|why| is_critic_gap(why) || [MONEY, NOT_CHECKED, NO_INDEPENDENCE].iter().any(|gap| why.starts_with(gap)))
                .map(str::to_string)
                .collect();
            reasons.sort_by_key(|why| why != MONEY);
            defer_candidates(std::slice::from_mut(unit), &[id], "");
            unit["unresolved"] = json!(reasons);
        }
        self.write(work)
    }

    fn record_in_metadata(&self, work: &Path, loose: &[String], finished: bool) -> Result<(), String> {
        let mut metadata = metadata_of(work);
        if !self.final_verifiers.is_empty() {
            let mut verifiers = metadata.get("final_verifiers").and_then(Value::as_array).cloned().unwrap_or_default();
            verifiers.extend(self.final_verifiers.iter().cloned());
            metadata.insert("final_verifiers".to_string(), verifiers.into());
        }
        if !self.merges.is_empty() {
            metadata.insert("merge_decisions".to_string(), json!(self.merges));
        }
        let mut gaps = self.gaps.clone();
        gaps.extend(self.open.unanswered.values().copied());
        note_gaps(&mut metadata, &gaps, finished);
        if !self.open.unanswered.is_empty() {
            metadata.insert("unchecked_open_problems".to_string(), json!(self.open.unanswered.keys().collect::<Vec<_>>()));
        }
        let unnamed: Vec<&String> = loose.iter().filter(|fingerprint| !self.records.contains_key(*fingerprint)).collect();
        if !unnamed.is_empty() {
            metadata.insert("unchecked_candidates".to_string(), json!(unnamed));
        }
        write_metadata(work, metadata)
    }
}

pub(super) async fn check_fixed(phase: &RunnerPhase<'_>, spent: &mut Spent) -> Result<BTreeMap<String, String>, Halt> {
    let work = phase.work;
    let mut found = Findings { ledger: ledger_values(work), ..Findings::default() };
    let candidates = candidates(work, &found.ledger);
    for (fingerprint, candidate) in &candidates {
        link(&mut found.ledger, fingerprint, candidate);
    }
    let mut ids = Ids::unused_in(&found.ledger);
    let mut runs = phase.runs(VALIDATED_AFTER, phase.cap, CHECKER_MINUTES);
    run_checkers(phase, &mut runs, &mut ids, spent, &candidates, &mut found).await?;
    Ok(candidates
        .into_keys()
        .map(|fingerprint| {
            let verdict = found.records.get(&fingerprint).and_then(|record| record["verdict"].as_str());
            let status = verdict.unwrap_or("unchecked").to_string();
            (fingerprint, status)
        })
        .collect())
}

async fn check_candidates(phase: &RunnerPhase<'_>, spent: &mut Spent) -> Result<(), Halt> {
    let work = phase.work;
    let mut found = Findings { ledger: ledger_values(work), open: OpenProblems::read(work), ..Findings::default() };
    if found.ledger.is_empty() {
        return Err(Halt::Failed("The check phase has no coverage ledger to work from.".to_string()));
    }
    let mut candidates = candidates(work, &found.ledger);
    found.write(work)?;

    let mut ids = Ids::unused_in(&found.ledger);
    let mut runs = phase.runs(VALIDATED_AFTER, phase.cap, CHECKER_MINUTES);
    ids.reserve(runs.kept_keys());
    let merged = merge_close(phase, &mut runs, &mut ids, spent, &found.open, &mut candidates, &mut found.ledger, &mut found.merges).await;

    for (fingerprint, candidate) in &candidates {
        link(&mut found.ledger, fingerprint, candidate);
    }
    let loose: Vec<String> =
        candidates.keys().filter(|fingerprint| !found.ledger.iter().any(|unit| holds(unit, fingerprint))).cloned().collect();
    found.write(work)?;

    let mut ran = match merged {
        Ok(()) => run_checkers(phase, &mut runs, &mut ids, spent, &candidates, &mut found).await,
        Err(halt) => Err(halt),
    };
    if ran.is_ok() {
        found.defer_unchecked(work)?;
        ran = look_again(phase, &mut runs, &mut ids, spent, &mut found.open, &candidates, &found.records).await;
    }
    found.record_in_metadata(work, &loose, ran.is_ok())?;
    ran?;
    validate_full(phase.tools, work, phase.stop).await.map_err(|failure| {
        let message = CheckFailure::message(failure);
        Halt::Failed(format!("The check phase left files that did not pass the check. {message}"))
    })
}

async fn run_checkers(
    phase: &RunnerPhase<'_>,
    runs: &mut AgentRuns<'_>,
    ids: &mut Ids,
    spent: &mut Spent,
    candidates: &BTreeMap<String, Vec<Value>>,
    found: &mut Findings,
) -> Result<(), Halt> {
    let (job, work) = (phase.job, phase.work);
    let skill = Skill::read(&phase.tools.skills.join("security-audit"))?;
    let hunted = found.ledger.clone();
    let architecture = agent_text(&work.join("out").join("architecture.md")).unwrap_or_default();
    let commit = read_trimmed(work.join("repo.sha")).unwrap_or_default();
    let architecture = format!("Commit: {commit}\n{architecture}");
    let open: HashMap<&str, Value> = candidates.keys().filter_map(|print| Some((print.as_str(), found.open.get(print)?.clone()))).collect();
    let prompt = |agent_id: &str, fingerprint: &str, stage: &Stage, record: Option<&Value>| {
        let units: Vec<Value> = hunted.iter().filter(|unit| holds(unit, fingerprint)).cloned().collect();
        let prior = prior_records(work, fingerprint);
        let about = About {
            skill: &skill,
            agent_id,
            fingerprint,
            units: &units,
            architecture: &architecture,
            prior: &prior,
            open: open.get(fingerprint),
            scope: &job.scope_paths,
        };
        match (stage, record) {
            (Stage::Tie { replacement }, _) => about.final_check(replacement),
            (Stage::Final, Some(record)) => about.final_check(record),
            _ => about.check(candidates.get(fingerprint).map(Vec::as_slice).unwrap_or_default()),
        }
    };

    let mut asked: HashMap<String, Asked> = HashMap::new();
    let ask = |runs: &mut AgentRuns<'_>,
               asked: &mut HashMap<String, Asked>,
               ids: &mut Ids,
               fingerprint: &str,
               stage: Stage,
               record: Option<&Value>| {
        let (kind, schema) = match stage {
            Stage::Check => ("checker", CHECK_ANSWER),
            Stage::Final => ("final-checker", FINAL_ANSWER),
            Stage::Tie { .. } => ("tie-checker", FINAL_ANSWER),
        };
        let judged = match &stage {
            Stage::Check => json!(candidates.get(fingerprint)),
            Stage::Final => json!(record),
            Stage::Tie { replacement } => replacement.clone(),
        };
        let job = json!({ "kind": kind, "fingerprint": fingerprint, "judged": judged });
        let key = runs.kept_key(&job).unwrap_or_else(|| ids.take(kind));
        runs.ask(Ask { key: key.clone(), job, prompt: prompt(&key, fingerprint, &stage, record), schema });
        asked.insert(key, Asked { fingerprint: fingerprint.to_string(), stage });
    };
    for fingerprint in candidates.keys() {
        ask(runs, &mut asked, ids, fingerprint, Stage::Check, None);
    }

    while let Some(turn) = runs.next(spent).await? {
        match turn {
            Turn::Answered(reply) => {
                let Some(this) = asked.get(reply.key()) else { continue };
                let read = match read_answer(phase, this, &reply).await? {
                    Ok(read) => read,
                    Err(why) => {
                        runs.refuse(reply, why);
                        continue;
                    }
                };
                runs.keep(&reply)?;
                let (agent_id, fingerprint, stage) = (reply.key().to_string(), this.fingerprint.clone(), this.stage.clone());
                let verified = |by: &str| json!({ "fingerprint": fingerprint, "agent_id": by });
                match (stage, read) {
                    (Stage::Check, Read::Decided(record)) => {
                        found.add_check(&agent_id, &record);
                        tell(phase.on_event, &record);
                        let deep = job.profile() == Profile::Deep;
                        if is_final(&record) && deep {
                            ask(runs, &mut asked, ids, &fingerprint, Stage::Final, Some(&record));
                        } else if is_final(&record) {
                            found.final_verifiers.push(verified(&agent_id));
                        }
                        found.decide(work, record)?;
                    }
                    (Stage::Final, Read::Verified) => found.final_verifiers.push(verified(&agent_id)),
                    (Stage::Final, Read::Replaced(record)) => {
                        if found.records.get(&fingerprint).is_some_and(|before| changes_the_claim(before, &record)) {
                            ask(runs, &mut asked, ids, &fingerprint, Stage::Tie { replacement: record }, None);
                        } else {
                            found.final_verifiers.push(verified(&agent_id));
                            found.decide(work, record)?;
                        }
                    }
                    (Stage::Tie { replacement }, Read::Verified) => {
                        if is_final(&replacement) {
                            found.final_verifiers.push(verified(&agent_id));
                        }
                        tell(phase.on_event, &replacement);
                        found.decide(work, replacement)?;
                    }
                    (Stage::Tie { replacement }, Read::Replaced(record)) => {
                        if changes_the_claim(&replacement, &record) {
                            ask(runs, &mut asked, ids, &fingerprint, Stage::Tie { replacement: record }, None);
                        } else {
                            if is_final(&record) {
                                found.final_verifiers.push(verified(&agent_id));
                            }
                            tell(phase.on_event, &record);
                            found.decide(work, record)?;
                        }
                    }
                    _ => found.dispute(work, &fingerprint, NO_INDEPENDENCE)?,
                }
            }
            Turn::GaveUp { key, why } => {
                let Some(this) = asked.get(&key) else { continue };
                let (gap, why) = match why {
                    GaveUp::NoMoney => (MONEY, String::new()),
                    GaveUp::Unusable(why) => (NOT_CHECKED, format!("Two tries gave no usable answer. The last: {why}")),
                };
                match this.stage {
                    Stage::Check => found.leave_unchecked(work, &this.fingerprint, gap, &why)?,
                    Stage::Final => {
                        let what = format!("candidate {} got no final verification. {why}", this.fingerprint);
                        found.note_gap(work, &this.fingerprint, gap, &what)?;
                    }
                    Stage::Tie { .. } => found.dispute(work, &this.fingerprint, gap)?,
                }
            }
        }
    }
    Ok(())
}

fn tell(on_event: OnEvent<'_>, record: &Value) {
    if !is_final(record) {
        return;
    }
    on_event(Event::Finding {
        fingerprint: record["fingerprint"].as_str().unwrap_or_default().to_string(),
        verdict: record["verdict"].as_str().unwrap_or_default().to_string(),
        severity: record["severity"]["overall_severity"].as_str().map(str::to_string),
    });
}
