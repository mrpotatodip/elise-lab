use super::check::{append_live, holds, is_final, prior_records, read_answer, tell, CHECKER_MINUTES};
use super::checker_prompt::{About, Skill, CHECK_ANSWER};
use super::files::{agent_text, read_trimmed};
use super::hunt::SHARE_KEPT_FOR_CHECK;
use super::merge::match_key;
use super::model;
use super::open_checks::{problems_in, OpenProblems};
use super::phases::{Halt, Limit, VALIDATED_AFTER};
use super::reuse::{Earlier, Same};
use super::runner_phase::{write_out, Ids, RunnerPhase};
use super::runner_phase::{MONEY, NOT_CHECKED};
use super::runs::{AgentRuns, Ask, GaveUp, Turn};
use super::spend::{money, Spent};
use crate::scan_start::EFFORT;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

const EARLY_FILE: &str = "early-checks.json";

struct Asked {
    fingerprint: String,
    records: Vec<Value>,
}

struct On<'a> {
    runs: AgentRuns<'a>,
    skill: Skill,
    commit: String,
    model: String,
    architecture: String,
    earlier: Earlier,
    open: OpenProblems,
    decided: BTreeSet<String>,
    seen: BTreeSet<String>,
    asked: HashMap<String, Asked>,
    done: Vec<Value>,
    closed: bool,
}

pub(super) struct EarlyChecks<'a> {
    on: Option<On<'a>>,
    spent: Spent,
    halt: Option<Halt>,
}

enum Got {
    Hunt(Result<Option<Turn>, Halt>),
    Early(Result<Option<Turn>, Halt>),
}

impl<'a> EarlyChecks<'a> {
    pub(super) fn new(phase: &RunnerPhase<'a>, spent: &Spent) -> EarlyChecks<'a> {
        let mut own = Spent::default();
        own.before = spent.before;
        let on = if phase.job.diff_base.is_some() { None } else { On::new(phase) };
        EarlyChecks { on, spent: own, halt: None }
    }

    pub(super) fn into_spent(self) -> Spent {
        if let Some(on) = &self.on {
            on.runs.is_counted_elsewhere();
        }
        self.spent
    }

    pub(super) fn start(&mut self, phase: &RunnerPhase<'_>, ids: &mut Ids, candidates: &[Value], ledger: &[Value]) {
        if let Some(on) = self.on.as_mut() {
            on.start(phase, ids, candidates, ledger);
        }
    }

    pub(super) async fn next_turn(
        &mut self,
        phase: &RunnerPhase<'_>,
        runs: &mut AgentRuns<'_>,
        spent: &mut Spent,
    ) -> Result<Option<Turn>, Halt> {
        loop {
            let Some(on) = self.on.as_mut().filter(|on| !on.asked.is_empty() && self.halt.is_none()) else {
                if let Some(on) = &self.on {
                    on.runs.leaves_the_queue();
                }
                let turn = runs.next(spent).await;
                return self.after_hunt(phase, turn).await;
            };
            if let Err(halt) = on.runs.start_now(&self.spent) {
                self.halt = Some(halt);
                continue;
            }
            let got = tokio::select! {
                turn = runs.next(spent) => Got::Hunt(turn),
                turn = on.runs.next(&mut self.spent) => Got::Early(turn),
            };
            match got {
                Got::Hunt(turn) => return self.after_hunt(phase, turn).await,
                Got::Early(turn) => match on.settled(turn) {
                    Ok(turn) => on.handle(phase, turn).await?,
                    Err(halt) => self.halt = Some(halt),
                },
            }
        }
    }

    async fn after_hunt(&mut self, phase: &RunnerPhase<'_>, turn: Result<Option<Turn>, Halt>) -> Result<Option<Turn>, Halt> {
        match turn {
            Ok(None) => self.halt.take().map_or(Ok(None), Err),
            Err(halt) => {
                self.drain(phase).await;
                Err(halt)
            }
            turn => turn,
        }
    }

    async fn drain(&mut self, phase: &RunnerPhase<'_>) {
        while let Some(on) = self.on.as_mut().filter(|on| !on.asked.is_empty() && self.halt.is_none()) {
            let turn = on.runs.next(&mut self.spent).await;
            match on.settled(turn) {
                Ok(turn) => {
                    if on.handle(phase, turn).await.is_err() {
                        break;
                    }
                }
                Err(halt) => self.halt = Some(halt),
            }
        }
    }

    pub(super) async fn finish(&mut self, phase: &RunnerPhase<'_>) -> Result<(), Halt> {
        self.drain(phase).await;
        self.halt.take().map_or(Ok(()), Err)
    }
}

impl<'a> On<'a> {
    fn new(phase: &RunnerPhase<'a>) -> Option<On<'a>> {
        let work = phase.work;
        let skill = Skill::read(&phase.tools.skills.join("security-audit")).ok()?;
        let commit = read_trimmed(work.join("repo.sha")).unwrap_or_default();
        let architecture = agent_text(&work.join("out").join("architecture.md")).unwrap_or_default();
        let decided = problems_in(work, "decided-problems.json");
        let checked_before = EarlyResults::read(work).checked();
        let mut runs = phase.runs(VALIDATED_AFTER, phase.cap, CHECKER_MINUTES);
        runs.spends_apart();
        runs.asks_slots_first();
        runs.spend_at_most(money(phase.cap * SHARE_KEPT_FOR_CHECK));
        Some(On {
            runs,
            skill,
            model: model::named_or_reported(work, &phase.job.model),
            architecture: format!("Commit: {commit}\n{architecture}"),
            commit,
            earlier: Earlier::read(work),
            open: OpenProblems::read(work),
            decided: decided.iter().filter_map(|problem| problem["fingerprint"].as_str()).map(str::to_string).collect(),
            seen: checked_before
                .iter()
                .flat_map(|entry| entry["identities"].as_array().into_iter().flatten())
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect(),
            asked: HashMap::new(),
            done: checked_before,
            closed: false,
        })
    }

    fn settled(&mut self, turn: Result<Option<Turn>, Halt>) -> Result<Option<Turn>, Halt> {
        match turn {
            Err(Halt::Limit { limit: Limit::Time { .. }, .. }) => {
                self.closed = true;
                self.asked.clear();
                Ok(None)
            }
            other => other,
        }
    }

    fn known(&self, fingerprint: &str) -> bool {
        self.open.has(fingerprint) || self.decided.contains(fingerprint)
    }

    fn start(&mut self, phase: &RunnerPhase<'_>, ids: &mut Ids, candidates: &[Value], ledger: &[Value]) {
        if self.closed {
            return;
        }
        let mut keys_of: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        let mut groups: BTreeMap<String, Vec<Value>> = BTreeMap::new();
        for record in candidates.iter().filter(|record| record["identity"].is_object()) {
            let key = match_key(&record["identity"]);
            if let Some(fingerprint) = record["fingerprint"].as_str() {
                keys_of.entry(fingerprint.to_string()).or_default().insert(key.clone());
            }
            let group = groups.entry(key).or_default();
            if !group.contains(record) {
                group.push(record.clone());
            }
        }
        for (key, records) in groups {
            if !self.seen.insert(key) {
                continue;
            }
            let prints: BTreeSet<String> = records.iter().filter_map(|record| record["fingerprint"].as_str()).map(str::to_string).collect();
            let apart = prints.iter().any(|print| keys_of.get(print).is_some_and(|keys| keys.len() > 1));
            if apart || (prints.len() > 1 && prints.iter().any(|print| self.known(print))) {
                continue;
            }
            let Some(fingerprint) = prints.first().cloned() else { continue };
            self.ask_about(phase, ids, &fingerprint, &prints, records, ledger);
        }
    }

    fn ask_about(
        &mut self,
        phase: &RunnerPhase<'_>,
        ids: &mut Ids,
        fingerprint: &str,
        prints: &BTreeSet<String>,
        records: Vec<Value>,
        ledger: &[Value],
    ) {
        let work = phase.work;
        let version = self.skill.version();
        let same = Same { commit: &self.commit, skill: &version, model: &self.model, effort: EFFORT };
        if self.earlier.find(&work.join("repo"), &same, fingerprint, &records[0]["identity"]).is_some() {
            return;
        }
        let job = json!({ "kind": "checker", "fingerprint": fingerprint, "judged": records });
        let key = self.runs.kept_key(&job).unwrap_or_else(|| ids.take("checker"));
        let units: Vec<Value> = ledger.iter().filter(|unit| prints.iter().any(|print| holds(unit, print))).cloned().collect();
        let prior = prior_records(work, fingerprint);
        let about = About {
            skill: &self.skill,
            agent_id: &key,
            fingerprint,
            units: &units,
            architecture: &self.architecture,
            prior: &prior,
            open: self.open.get(fingerprint),
            scope: &phase.job.scope_paths,
        };
        let prompt = about.check(&records);
        self.runs.ask(Ask { key: key.clone(), job, prompt, schema: CHECK_ANSWER, files: true });
        self.asked.insert(key, Asked { fingerprint: fingerprint.to_string(), records });
    }

    async fn handle(&mut self, phase: &RunnerPhase<'_>, turn: Option<Turn>) -> Result<(), Halt> {
        match turn {
            None => self.asked.clear(),
            Some(Turn::GaveUp { key, why }) => {
                let Some(asked) = self.asked.remove(&key) else { return Ok(()) };
                let GaveUp::Unusable(why) = why else { return Ok(()) };
                let said = format!("Two tries gave no usable answer. The last: {why}");
                let unchecked = json!({ "gap": NOT_CHECKED, "why": said });
                self.remember(phase, &key, &asked, json!({ "unchecked": unchecked }))?;
            }
            Some(Turn::Answered(reply)) => {
                let Some(asked) = self.asked.get(reply.key()) else { return Ok(()) };
                let (record, basis) = match read_answer(phase, &asked.fingerprint, &asked.records, &reply).await? {
                    Ok(read) => read,
                    Err(why) => {
                        self.runs.refuse(reply, why);
                        return Ok(());
                    }
                };
                self.runs.keep(&reply)?;
                let Some(asked) = self.asked.remove(reply.key()) else { return Ok(()) };
                self.finished(phase, reply.key(), asked, record, basis)?;
            }
        }
        Ok(())
    }

    fn finished(&mut self, phase: &RunnerPhase<'_>, key: &str, asked: Asked, record: Value, mut basis: Value) -> Result<(), String> {
        basis["identity"] = record["identity"].clone();
        basis["skill"] = json!(self.skill.version());
        basis["record"] = record.clone();
        tell(phase.on_event, &record);
        if is_final(&record) {
            append_live(phase.work, &record);
        }
        self.remember(phase, key, &asked, json!({ "record": record, "basis": basis }))
    }

    fn remember(&mut self, phase: &RunnerPhase<'_>, key: &str, asked: &Asked, mut outcome: Value) -> Result<(), String> {
        let identities: BTreeSet<String> = asked.records.iter().map(|hunted| match_key(&hunted["identity"])).collect();
        outcome["key"] = json!(key);
        outcome["fingerprint"] = json!(asked.fingerprint);
        outcome["identities"] = json!(identities);
        self.done.push(outcome);
        write_out(phase.work, EARLY_FILE, &Value::Array(self.done.clone()))
    }
}

pub(super) enum Picked {
    Checked { key: String, record: Value, basis: Value, sent: bool },
    Unchecked { gap: &'static str, why: String },
}

pub(super) struct EarlyResults(Vec<Value>);

fn rank(entry: &Value) -> u8 {
    match entry["record"]["verdict"].as_str() {
        Some("confirmed") => 0,
        Some("needs_validation") => 1,
        Some(_) => 2,
        None => 3,
    }
}

impl EarlyResults {
    pub(super) fn read(work: &Path) -> EarlyResults {
        let entries = agent_text(&work.join("out").join(EARLY_FILE)).and_then(|text| serde_json::from_str::<Vec<Value>>(&text).ok());
        EarlyResults(entries.unwrap_or_default())
    }

    fn checked(self) -> Vec<Value> {
        self.0.into_iter().filter(|entry| !entry["record"].is_null()).collect()
    }

    pub(super) fn pick(&self, fingerprint: &str, records: &[Value], open: &OpenProblems) -> Option<Picked> {
        if self.0.is_empty() || records.is_empty() {
            return None;
        }
        let mut found: BTreeMap<&str, &Value> = BTreeMap::new();
        for record in records {
            record["identity"].as_object()?;
            let identity = match_key(&record["identity"]);
            let held = |entry: &&Value| entry["identities"].as_array().is_some_and(|keys| keys.iter().any(|key| *key == identity));
            let entry = self.0.iter().find(held)?;
            found.insert(entry["key"].as_str()?, entry);
        }
        if open.has(fingerprint) && !found.values().any(|entry| entry["fingerprint"] == fingerprint) {
            return None;
        }
        let order =
            |entry: &&&Value| (rank(entry), entry["fingerprint"] != fingerprint, entry["key"].as_str().unwrap_or_default().to_string());
        let best = found.values().min_by_key(order)?;
        if best["record"].is_null() {
            let gap = if best["unchecked"]["gap"] == MONEY { MONEY } else { NOT_CHECKED };
            return Some(Picked::Unchecked { gap, why: best["unchecked"]["why"].as_str().unwrap_or_default().to_string() });
        }
        let mut record = best["record"].clone();
        let mut basis = best["basis"].clone();
        let sent = best["fingerprint"] == fingerprint;
        record["fingerprint"] = json!(fingerprint);
        basis["fingerprint"] = json!(fingerprint);
        basis["record"] = record.clone();
        Some(Picked::Checked { key: best["key"].as_str()?.to_string(), record, basis, sent })
    }
}
