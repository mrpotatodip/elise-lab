use super::answer::{check_record, clean_places, places_of, Refused};
use super::candidates::candidates;
use super::checker_prompt::{About, Skill, CHECK_ANSWER};
use super::checks::{ledger_values, validate_full, CheckFailure};
use super::control::{Event, OnEvent};
use super::critic::{encoded, is_critic_gap, CLASS_PREFIX};
use super::early_check::{EarlyResults, Picked};
use super::facts::decide;
use super::files::agent_text;
use super::files::{read_trimmed, LIVE_FINDINGS_FILE};
use super::merge::merge_close;
use super::model;
use super::open_checks::{look_again, OpenProblems};
use super::phases::{Halt, VALIDATED_AFTER};
use super::reuse::{Earlier, Reused, Same};
use super::runner_phase::{
    listed, metadata_of, note_gaps, short, write_metadata, write_out, Ids, RunnerPhase, MONEY, NOT_CHECKED, NO_INDEPENDENCE,
};
use super::runs::{AgentRuns, Ask, GaveUp, Reply, Turn};
use super::spend::Spent;
use crate::ledger::{apply_check_updates, defer_candidates, Check, Method};
use crate::scan_start::EFFORT;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::io::Write;
use std::path::Path;

pub(super) const CHECKER_MINUTES: u64 = 8;
const STATUS_FACTS_FILE: &str = "status-facts.json";

#[derive(Default)]
struct Findings {
    records: BTreeMap<String, Value>,
    ledger: Vec<Value>,
    final_verifiers: Vec<Value>,
    gaps: BTreeSet<&'static str>,
    unchecked: BTreeSet<String>,
    open: OpenProblems,
    merges: Vec<Value>,
    bases: BTreeMap<String, Value>,
}

pub(super) async fn check_phase(phase: RunnerPhase<'_>, spent: &mut Spent) -> Result<(), Halt> {
    let shown = phase.begin(VALIDATED_AFTER);
    let ran = check_candidates(&phase, spent).await;
    phase.end(shown, spent).await;
    ran
}

pub(super) fn is_final(record: &Value) -> bool {
    matches!(record["verdict"].as_str(), Some("confirmed" | "needs_validation"))
}

pub(super) fn append_live(work: &Path, record: &Value) {
    let path = work.join("out").join(LIVE_FINDINGS_FILE);
    let _ = fs::OpenOptions::new().create(true).append(true).open(path).and_then(|mut file| writeln!(file, "{record}"));
}

pub(super) fn holds(unit: &Value, fingerprint: &str) -> bool {
    unit["agent_id"].is_string() && ["result_fingerprints", "unresolved"].iter().any(|field| listed(unit, field).any(|v| v == fingerprint))
}

fn covers(unit: &Value, field: &str, file: &str) -> bool {
    listed(unit, field).any(|path| file == path || file.strip_prefix(path).is_some_and(|rest| rest.starts_with('/')))
}

fn link(ledger: &mut Vec<Value>, fingerprint: &str, candidate: &[Value]) {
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
    } else if let Some(mut unit) = candidate.iter().find_map(unit_of_a_lead) {
        name_in(&mut unit, fingerprint);
        ledger.push(unit);
        ledger.sort_by(|a, b| a["coverage_id"].as_str().cmp(&b["coverage_id"].as_str()));
    }
}

fn unit_of_a_lead(lead: &Value) -> Option<Value> {
    let reader = lead["read_by"].as_str()?;
    let file = lead["trace"][0]["file"].as_str()?;
    let folder = file.rsplit_once('/').map_or(".", |(folder, _)| folder);
    let class = format!("{CLASS_PREFIX}Obvious things");
    let refs = [file, file, folder, &class];
    let read = Check {
        agent_id: reader.to_string(),
        reviewed_paths: vec![file.to_string()],
        invariant: "The code of this file holds no obvious problem".to_string(),
        method: Method::Source,
        result: short(lead["title"].as_str().unwrap_or_default()),
        artifact: None,
    };
    Some(json!({
        "coverage_id": refs.map(encoded).join("::"),
        "canonical_refs": { "surface": file, "boundary": file, "subsystem": folder, "attack_class": class },
        "surface": file, "boundary": file, "subsystem": folder, "attack_class": class,
        "starting_paths": [file], "ordinary_attack_class_block": class, "selected_companion_blocks": [], "excluded_blocks": [],
        "prior_status": "none", "attempts": [], "wave": 1, "status": "candidate", "agent_id": reader,
        "reviewed_paths": [file], "local_checks": [read], "result_fingerprints": [], "unresolved": []
    }))
}

fn is_unit_of_a_lead(unit: &Value) -> bool {
    unit["agent_id"].as_str().is_some_and(|id| id.starts_with("lead-"))
}

fn name_in(unit: &mut Value, fingerprint: &str) {
    let mut held: Vec<String> = listed(unit, "result_fingerprints").map(str::to_string).collect();
    if !held.iter().any(|known| known == fingerprint) {
        held.push(fingerprint.to_string());
    }
    unit["result_fingerprints"] = json!(held);
    unit["status"] = json!("candidate");
}

pub(super) fn prior_records(work: &Path, fingerprint: &str) -> Vec<Value> {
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

fn set_advice(record: &mut Value, decision: &str, repo: &Value) {
    let Some(fields) = record.as_object_mut() else { return };
    fields.remove("missing_repo");
    if decision == "needs_validation" {
        if repo.is_object() {
            fields.insert("missing_repo".to_string(), repo.clone());
        }
    } else {
        fields.remove("estimated_severity");
        fields.remove("suggested_fix");
    }
}

fn whole_places(record: &Value, list: &str, texts: &[&str]) -> Vec<Value> {
    let whole = |place: &Value| {
        let mut kept = json!({ "line": place["line"].as_u64().filter(|line| *line > 0)? });
        for field in texts {
            kept[*field] = json!(place[*field].as_str().map(short).filter(|text| !text.is_empty())?);
        }
        Some(kept)
    };
    let mut places: Vec<Value> = Vec::new();
    for place in record[list].as_array().into_iter().flatten().filter_map(whole) {
        if !places.contains(&place) {
            places.push(place);
        }
    }
    places
}

fn whole_rejection(asked: &str, given: &Value, candidate: &[Value], row: &str, facts: &Value) -> Value {
    let hunted = candidate.first().unwrap_or(&Value::Null);
    let text = |field: &str| [given, hunted].iter().filter_map(|record| record[field].as_str()).map(short).find(|text| !text.is_empty());
    let places = |record: &Value, list: &str, texts: &[&str]| Some(whole_places(record, list, texts)).filter(|places| !places.is_empty());
    let step = ["kind", "file", "scope", "description"];
    let seen = ["file", "description"];
    let trace = places(given, "trace", &step).or_else(|| places(hunted, "trace", &step)).unwrap_or_default();
    let evidence = places(given, "evidence", &seen).unwrap_or_else(|| whole_places(&json!({ "trace": trace }), "trace", &seen));
    let title = text("title").unwrap_or_else(|| asked.to_string());
    let looked_for = facts["guard"]["looked_for"].as_str().unwrap_or_default();
    let found = match row {
        "no_entry" => format!("The checker found no place where an untrusted value enters. It looked for this guard: {looked_for}"),
        "no_reach" => {
            format!("The checker found no way for the untrusted value to reach the harmful place. It looked for this guard: {looked_for}")
        }
        _ => format!("The checker found a guard that stops it: {looked_for}"),
    };
    json!({
        "verdict": "rejected", "fingerprint": asked, "title": title,
        "description": text("description").unwrap_or_else(|| title.clone()),
        "claimed_root_cause": text("claimed_root_cause").unwrap_or(title),
        "trace": trace, "evidence": evidence,
        "reason": given["reason"].as_str().map(short).filter(|text| !text.is_empty()).unwrap_or_else(|| short(&found)),
    })
}

pub(super) async fn read_answer(
    phase: &RunnerPhase<'_>,
    asked: &str,
    candidate: &[Value],
    reply: &Reply,
) -> Result<Result<(Value, Value), String>, Halt> {
    let answer = &reply.answer;
    let decided = match decide(&phase.work.join("repo"), &answer["facts"]) {
        Ok(decided) => decided,
        Err(why) => return Ok(Err(why)),
    };
    let decision = decided.status;
    let mut record = answer["record"].clone();
    let Some(fields) = record.as_object_mut() else {
        return Ok(Err("record must be an object".to_string()));
    };
    let verdict = fields.entry("verdict").or_insert_with(|| json!(decision));
    if verdict != decision {
        return Ok(Err(format!("the facts give {decision} (row {}), so the record's verdict must be {decision}", decided.row)));
    }
    let blocker = decided.facts["missing"]["blocker"].clone();
    if decision == "needs_validation" && record["blocker"] != blocker {
        return Ok(Err(format!("the record's blocker must be {blocker}, the one the facts name")));
    }
    let basis = json!({ "fingerprint": asked, "status": decision, "row": decided.row, "facts": decided.facts });
    clean_places(&phase.work.join("repo"), &mut record);
    set_advice(&mut record, decision, &decided.facts["missing"]["repo"]);
    let identity = candidate.iter().map(|hunted| &hunted["identity"]).find(|identity| identity.is_object());
    let mut refused = refusal_of(phase, asked, identity, reply.key(), &mut record).await?;
    if refused.is_some() && decision == "rejected" && reply.may_keep_part() {
        record = whole_rejection(asked, &record, candidate, decided.row, &decided.facts);
        refused = refusal_of(phase, asked, identity, reply.key(), &mut record).await?;
    }
    Ok(refused.map_or(Ok((record, basis)), Err))
}

async fn refusal_of(
    phase: &RunnerPhase<'_>,
    asked: &str,
    identity: Option<&Value>,
    key: &str,
    record: &mut Value,
) -> Result<Option<String>, Halt> {
    if record["fingerprint"].as_str() != Some(asked) {
        return Ok(Some(format!("the record's fingerprint must be {asked}")));
    }
    if let Some(identity) = identity {
        record["identity"] = identity.clone();
    }
    match check_record(phase.tools, phase.work, phase.stop, key, record).await {
        Ok(()) => Ok(None),
        Err(Refused::Answer(why)) => Ok(Some(why)),
        Err(Refused::Environment(why)) => Err(Halt::Failed(why)),
    }
}

impl Findings {
    fn write(&self, work: &Path) -> Result<(), String> {
        write_out(work, "findings.json", &Value::Array(self.records.values().cloned().collect()))?;
        write_out(work, "coverage-ledger.json", &Value::Array(self.ledger.clone()))?;
        if !self.bases.is_empty() {
            write_out(work, STATUS_FACTS_FILE, &Value::Array(self.bases.values().cloned().collect()))?;
        }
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
        self.ledger.retain(|unit| !(is_unit_of_a_lead(unit) && unit["status"] == "covered"));
    }

    fn decide(&mut self, work: &Path, record: Value) -> Result<(), String> {
        self.decide_as(work, record, true)
    }

    fn decide_as(&mut self, work: &Path, record: Value, send_live: bool) -> Result<(), String> {
        let Some(fingerprint) = record["fingerprint"].as_str().map(str::to_string) else {
            return Ok(());
        };
        self.settle_units(&fingerprint, is_final(&record));
        if is_final(&record) && send_live {
            append_live(work, &record);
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

pub(super) async fn check_saved_candidates(phase: &RunnerPhase<'_>, spent: &mut Spent) -> Result<BTreeMap<String, String>, Halt> {
    let work = phase.work;
    let mut found = Findings { ledger: ledger_values(work), ..Findings::default() };
    let candidates = candidates(work, &found.ledger);
    for (fingerprint, candidate) in &candidates {
        link(&mut found.ledger, fingerprint, candidate);
    }
    let mut ids = Ids::unused_in(&found.ledger);
    let mut runs = phase.runs(VALIDATED_AFTER, phase.cap, CHECKER_MINUTES);
    run_checkers(phase, &mut runs, &mut ids, spent, &candidates, &mut found, &Earlier::default()).await?;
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
        Ok(()) => run_checkers(phase, &mut runs, &mut ids, spent, &candidates, &mut found, &Earlier::read(work)).await,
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
    earlier: &Earlier,
) -> Result<(), Halt> {
    let (job, work) = (phase.job, phase.work);
    let skill = Skill::read(&phase.tools.skills.join("security-audit"))?;
    let (skill_version, model) = (skill.version(), model::named_or_reported(work, &job.model));
    let commit_sha = read_trimmed(work.join("repo.sha")).unwrap_or_default();
    let same = Same { commit: &commit_sha, skill: &skill_version, model: &model, effort: EFFORT };
    let mut reused: Vec<Reused> = Vec::new();
    let early = EarlyResults::read(work);
    let mut checked_early: Vec<(String, Picked)> = Vec::new();
    let hunted = found.ledger.clone();
    let architecture = agent_text(&work.join("out").join("architecture.md")).unwrap_or_default();
    let commit = read_trimmed(work.join("repo.sha")).unwrap_or_default();
    let architecture = format!("Commit: {commit}\n{architecture}");
    let open: HashMap<&str, Value> = candidates.keys().filter_map(|print| Some((print.as_str(), found.open.get(print)?.clone()))).collect();
    let mut asked: HashMap<String, String> = HashMap::new();
    for (fingerprint, candidate) in candidates {
        let identity = candidate.iter().map(|hunted| &hunted["identity"]).find(|identity| identity.is_object());
        if let Some(kept) = identity.and_then(|identity| earlier.find(&work.join("repo"), &same, fingerprint, identity)) {
            reused.push(kept);
            continue;
        }
        if let Some(picked) = early.pick(fingerprint, candidate, &found.open) {
            checked_early.push((fingerprint.clone(), picked));
            continue;
        }
        let job_of_run = json!({ "kind": "checker", "fingerprint": fingerprint, "judged": candidate });
        let key = runs.kept_key(&job_of_run).unwrap_or_else(|| ids.take("checker"));
        let units: Vec<Value> = hunted.iter().filter(|unit| holds(unit, fingerprint)).cloned().collect();
        let prior = prior_records(work, fingerprint);
        let about = About {
            skill: &skill,
            agent_id: &key,
            fingerprint,
            units: &units,
            architecture: &architecture,
            prior: &prior,
            open: open.get(fingerprint.as_str()),
            scope: &job.scope_paths,
        };
        let prompt = about.check(&work.join("repo"), candidate);
        runs.ask(Ask { key: key.clone(), job: job_of_run, prompt, schema: CHECK_ANSWER, files: true });
        asked.insert(key, fingerprint.clone());
    }

    for Reused { record, basis } in reused {
        let Some(fingerprint) = record["fingerprint"].as_str().map(str::to_string) else { continue };
        let key = ids.take("reuse");
        found.add_check(&key, &record);
        tell(phase.on_event, &record);
        if is_final(&record) {
            found.final_verifiers.push(json!({ "fingerprint": fingerprint, "agent_id": key }));
        }
        found.bases.insert(fingerprint, basis);
        found.decide(work, record)?;
    }

    for (fingerprint, picked) in checked_early {
        match picked {
            Picked::Unchecked { gap, why } => found.leave_unchecked(work, &fingerprint, gap, &why)?,
            Picked::Checked { key, record, basis, sent } => {
                found.add_check(&key, &record);
                if is_final(&record) {
                    found.final_verifiers.push(json!({ "fingerprint": fingerprint, "agent_id": key }));
                }
                found.bases.insert(fingerprint, basis);
                found.decide_as(work, record, !sent)?;
            }
        }
    }

    while let Some(turn) = runs.next(spent).await? {
        match turn {
            Turn::Answered(reply) => {
                let Some(fingerprint) = asked.get(reply.key()) else { continue };
                let hunted = candidates.get(fingerprint).map(Vec::as_slice).unwrap_or_default();
                let (record, basis) = match read_answer(phase, fingerprint, hunted, &reply).await? {
                    Ok(read) => read,
                    Err(why) => {
                        runs.refuse(reply, why);
                        continue;
                    }
                };
                runs.keep(&reply)?;
                found.add_check(reply.key(), &record);
                tell(phase.on_event, &record);
                if is_final(&record) {
                    found.final_verifiers.push(json!({ "fingerprint": fingerprint, "agent_id": reply.key() }));
                }
                let mut basis = basis;
                basis["identity"] = record["identity"].clone();
                basis["skill"] = json!(skill_version);
                basis["record"] = record.clone();
                found.bases.insert(fingerprint.clone(), basis);
                found.decide(work, record)?;
            }
            Turn::GaveUp { key, why } => {
                let Some(fingerprint) = asked.get(&key) else { continue };
                let (gap, why) = match why {
                    GaveUp::NoMoney => (MONEY, String::new()),
                    GaveUp::Unusable(why) => (NOT_CHECKED, format!("Two tries gave no usable answer. The last: {why}")),
                };
                found.leave_unchecked(work, fingerprint, gap, &why)?;
            }
        }
    }
    Ok(())
}

pub(super) fn tell(on_event: OnEvent<'_>, record: &Value) {
    if !is_final(record) {
        return;
    }
    on_event(Event::Finding {
        fingerprint: record["fingerprint"].as_str().unwrap_or_default().to_string(),
        verdict: record["verdict"].as_str().unwrap_or_default().to_string(),
        severity: record["severity"]["overall_severity"].as_str().map(str::to_string),
    });
}
