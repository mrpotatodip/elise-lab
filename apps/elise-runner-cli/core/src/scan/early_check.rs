use super::candidates::{is_kept_in, keep_candidates, kept_so_far};
use super::check::{append_live, holds, is_final, prior_records, read_answer, tell, CHECKER_MINUTES};
use super::checker_prompt::{About, Skill, CHECK_ANSWER};
use super::checks::ledger_values;
use super::files::{agent_text, read_trimmed};
use super::hunt::SHARE_KEPT_FOR_CHECK;
use super::lead_code::{lead_code, LeadCode};
use super::leads::{leads_prompt, read_leads, Leads, LEADS_ANSWER};
use super::merge::{match_key, Question};
use super::model;
use super::open_checks::{problems_in, OpenProblems};
use super::phases::{Halt, Limit, VALIDATED_AFTER};
use super::reuse::{version_of, Earlier, Same};
use super::runner_phase::{note_leads_left_out, write_out, Ids, RunnerPhase, MONEY, NOT_CHECKED};
use super::runs::{AgentRuns, Ask, GaveUp, Reply, Turn};
use super::spend::{money, Spent};
use crate::scan_start::EFFORT;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;
use tokio::task::JoinHandle;

pub(super) const EARLY_FILE: &str = "early-checks.json";

struct Asked {
    fingerprint: String,
    records: Vec<Value>,
}

struct EarlyRuns<'a> {
    runs: AgentRuns<'a>,
    code: Option<JoinHandle<LeadCode>>,
    left_out: Vec<String>,
    ids: Ids,
    skill: Skill,
    commit: String,
    earlier: Earlier,
    open: OpenProblems,
    decided: BTreeSet<String>,
    seen: BTreeSet<String>,
    asked: HashMap<String, Asked>,
    reading: BTreeSet<String>,
    comparing: HashMap<String, Question>,
    done: Vec<Value>,
    closed: bool,
}

pub(super) struct EarlyChecks<'a> {
    on: Option<EarlyRuns<'a>>,
    spent: Spent,
    halt: Option<Halt>,
}

enum Got {
    Code(LeadCode),
    Hunt(Result<Option<Turn>, Halt>),
    Early(Result<Option<Turn>, Halt>),
}

impl<'a> EarlyChecks<'a> {
    pub(super) fn new(phase: &RunnerPhase<'a>, spent_before: f64) -> EarlyChecks<'a> {
        let mut own = Spent::default();
        own.before = spent_before;
        let on = if phase.job.is_diff_scan() { None } else { EarlyRuns::new(phase) };
        EarlyChecks { on, spent: own, halt: None }
    }

    pub(super) fn run_beside(&self) -> bool {
        self.on.as_ref().is_some_and(EarlyRuns::is_busy)
    }

    pub(super) fn into_spent(self) -> Spent {
        if let Some(on) = &self.on {
            on.runs.stops_counting_its_spend();
        }
        self.spent
    }

    pub(super) fn start(&mut self, phase: &RunnerPhase<'_>, candidates: &[Value], ledger: &[Value]) {
        if let Some(on) = self.on.as_mut() {
            on.start(phase, candidates, ledger);
        }
    }

    pub(super) fn compare_close(&mut self, phase: &RunnerPhase<'_>, ledger: &[Value]) {
        let Some(on) = self.on.as_mut().filter(|on| !on.closed) else { return };
        let Some(question) = Question::about_close(&phase.tools.skills, phase.work, &on.open, ledger) else { return };
        if on.comparing.values().any(|asked| asked.job == question.job) || on.runs.kept_key(&question.job).is_some() {
            return;
        }
        let key = on.ids.take("merge");
        on.runs.ask(question.ask(&key));
        on.comparing.insert(key, question);
    }

    pub(super) async fn next_turn(
        &mut self,
        phase: &RunnerPhase<'_>,
        runs: &mut AgentRuns<'_>,
        spent: &mut Spent,
    ) -> Result<Option<Turn>, Halt> {
        loop {
            let Some(on) = self.on.as_mut().filter(|on| on.is_busy() && self.halt.is_none()) else {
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
            let waits = on.waits_for_answers();
            let got = tokio::select! {
                turn = runs.next(spent) => Got::Hunt(turn),
                turn = on.runs.next(&mut self.spent), if waits => Got::Early(turn),
                code = read_to_the_end(&mut on.code) => Got::Code(code),
            };
            match got {
                Got::Hunt(turn) => return self.after_hunt(phase, turn).await,
                Got::Code(code) => on.ask_for_leads(phase, code),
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
                if let Some(on) = self.on.as_mut() {
                    on.code = None;
                }
                self.drain(phase).await;
                Err(halt)
            }
            turn => turn,
        }
    }

    pub(super) async fn read_saved_leads(&mut self, phase: &RunnerPhase<'_>) -> Result<(), Halt> {
        if let Some(on) = self.on.as_mut() {
            on.finish_the_code(phase).await;
        }
        while let Some(on) = self.on.as_mut().filter(|on| !on.reading.is_empty() && on.runs.has_a_ready_turn() && self.halt.is_none()) {
            let turn = on.runs.next(&mut self.spent).await;
            match on.settled(turn) {
                Ok(turn) => on.handle(phase, turn).await?,
                Err(halt) => self.halt = Some(halt),
            }
        }
        Ok(())
    }

    async fn drain(&mut self, phase: &RunnerPhase<'_>) {
        while let Some(on) = self.on.as_mut().filter(|on| on.is_busy() && self.halt.is_none()) {
            if on.code.is_some() {
                on.finish_the_code(phase).await;
                continue;
            }
            let turn = on.runs.next(&mut self.spent).await;
            let handled = match on.settled(turn) {
                Ok(turn) => on.handle(phase, turn).await,
                Err(halt) => Err(halt),
            };
            self.halt = handled.err();
        }
    }

    pub(super) async fn finish(&mut self, phase: &RunnerPhase<'_>) -> Result<(), Halt> {
        self.drain(phase).await;
        if let Some(on) = &self.on {
            note_leads_left_out(phase.work, &on.left_out)?;
        }
        self.halt.take().map_or(Ok(()), Err)
    }
}

async fn read_to_the_end(code: &mut Option<JoinHandle<LeadCode>>) -> LeadCode {
    let Some(reading) = code else { return std::future::pending().await };
    let read = reading.await.unwrap_or_default();
    *code = None;
    read
}

impl<'a> EarlyRuns<'a> {
    fn new(phase: &RunnerPhase<'a>) -> Option<EarlyRuns<'a>> {
        let work = phase.work;
        let (repo, scope) = (work.join("repo"), phase.job.scope_paths.clone());
        let skill = Skill::read(&phase.tools.skills.join("security-audit")).ok()?;
        let commit = read_trimmed(work.join("repo.sha")).unwrap_or_default();
        let decided = problems_in(work, "decided-problems.json");
        let checked_before = EarlyResults::read(work).checked();
        let mut runs = phase.runs(VALIDATED_AFTER, phase.cap, CHECKER_MINUTES);
        let mut ids = Ids::unused_in(&ledger_values(work));
        ids.reserve(runs.kept_keys());
        runs.spends_apart();
        runs.asks_slots_first();
        runs.spend_at_most(money(phase.cap * SHARE_KEPT_FOR_CHECK));
        Some(EarlyRuns {
            runs,
            code: Some(tokio::task::spawn_blocking(move || lead_code(&repo, &scope).unwrap_or_default())),
            left_out: Vec::new(),
            ids,
            skill,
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
            reading: BTreeSet::new(),
            comparing: HashMap::new(),
            done: checked_before,
            closed: false,
        })
    }

    fn settled(&mut self, turn: Result<Option<Turn>, Halt>) -> Result<Option<Turn>, Halt> {
        match turn {
            Err(Halt::Limit { limit: Limit::Time { .. }, .. }) => {
                self.closed = true;
                self.stop_waiting();
                Ok(None)
            }
            other => other,
        }
    }

    fn known(&self, fingerprint: &str) -> bool {
        self.open.has(fingerprint) || self.decided.contains(fingerprint)
    }

    fn start(&mut self, phase: &RunnerPhase<'_>, candidates: &[Value], ledger: &[Value]) {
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
            self.ask_about(phase, &fingerprint, &prints, records, ledger);
        }
    }

    fn ask_about(&mut self, phase: &RunnerPhase<'_>, fingerprint: &str, prints: &BTreeSet<String>, records: Vec<Value>, ledger: &[Value]) {
        let work = phase.work;
        let version = self.skill.version();
        let model = model::named_or_reported(work, &phase.job.model);
        let architecture = agent_text(&work.join("out").join("architecture.md")).unwrap_or_default();
        let architecture = format!("Commit: {}\n{architecture}", self.commit);
        let same = Same { commit: &self.commit, skill: &version, model: &model, effort: EFFORT };
        if self.earlier.find(&work.join("repo"), &same, fingerprint, &records[0]["identity"]).is_some() {
            return;
        }
        let job = json!({ "kind": "checker", "fingerprint": fingerprint, "judged": records });
        let key = self.runs.kept_key(&job).unwrap_or_else(|| self.ids.take("checker"));
        let units: Vec<Value> = ledger.iter().filter(|unit| prints.iter().any(|print| holds(unit, print))).cloned().collect();
        let prior = prior_records(work, fingerprint);
        let about = About {
            skill: &self.skill,
            agent_id: &key,
            fingerprint,
            units: &units,
            architecture: &architecture,
            prior: &prior,
            open: self.open.get(fingerprint),
            scope: &phase.job.scope_paths,
        };
        let prompt = about.check(&work.join("repo"), &records);
        self.runs.ask(Ask { key: key.clone(), job, prompt, schema: CHECK_ANSWER, files: true });
        self.asked.insert(key, Asked { fingerprint: fingerprint.to_string(), records });
    }

    async fn finish_the_code(&mut self, phase: &RunnerPhase<'_>) {
        if self.code.is_some() {
            let code = read_to_the_end(&mut self.code).await;
            self.ask_for_leads(phase, code);
        }
    }

    fn ask_for_leads(&mut self, phase: &RunnerPhase<'_>, code: LeadCode) {
        if !code.left_out.is_empty() {
            self.left_out.push(format!("files the first reading had no room for: {}", code.left_out.join(", ")));
        }
        for code in &code.parts {
            let Ok(prompt) = leads_prompt(&phase.tools.skills.join("security-audit"), phase.job, phase.work, code) else { return };
            let job = json!({ "kind": "lead", "code": version_of(&[code.as_str()]) });
            let key = self.runs.kept_key(&job).unwrap_or_else(|| self.ids.take("lead"));
            self.reading.insert(key.clone());
            self.runs.ask(Ask { key, job, prompt, schema: LEADS_ANSWER, files: false });
        }
    }

    fn take_leads(&mut self, phase: &RunnerPhase<'_>, reply: Reply) -> Result<(), Halt> {
        let read = read_leads(&phase.work.join("repo"), &phase.job.scope_paths, reply.key(), &reply.answer);
        let read = read.and_then(|leads| {
            if leads.found.is_empty() && !leads.refused.is_empty() && !reply.may_keep_part() {
                return Err(leads.refused.join(". "));
            }
            Ok(leads)
        });
        let Leads { mut found, refused } = match read {
            Ok(leads) => leads,
            Err(why) => {
                self.runs.refuse(reply, why);
                return Ok(());
            }
        };
        self.runs.keep(&reply)?;
        self.reading.remove(reply.key());
        self.left_out.extend(refused);
        let before = kept_so_far(phase.work);
        let decided = |lead: &Value| lead["fingerprint"].as_str().is_some_and(|print| self.decided.contains(print));
        found.retain(|lead| !decided(lead) && !is_kept_in(&before, lead));
        keep_candidates(phase.work, found.clone())?;
        self.start(phase, &found, &ledger_values(phase.work));
        Ok(())
    }

    fn waits_for_answers(&self) -> bool {
        !self.asked.is_empty() || !self.reading.is_empty() || !self.comparing.is_empty()
    }

    fn is_busy(&self) -> bool {
        self.code.is_some() || self.waits_for_answers()
    }

    fn stop_waiting(&mut self) {
        self.comparing.clear();
        self.asked.clear();
        self.reading.clear();
    }

    async fn handle(&mut self, phase: &RunnerPhase<'_>, turn: Option<Turn>) -> Result<(), Halt> {
        match turn {
            None => {
                self.stop_waiting();
                Ok(())
            }
            Some(Turn::Answered(reply)) if self.comparing.contains_key(reply.key()) => self.take_comparison(reply),
            Some(Turn::Answered(reply)) if self.reading.contains(reply.key()) => self.take_leads(phase, reply),
            Some(Turn::Answered(reply)) => self.take_check(phase, reply).await,
            Some(Turn::GaveUp { key, why }) => self.lose(phase, &key, why),
        }
    }

    fn take_comparison(&mut self, reply: Reply) -> Result<(), Halt> {
        match self.comparing[reply.key()].check(&reply) {
            Ok(()) => {
                self.runs.keep(&reply)?;
                self.comparing.remove(reply.key());
            }
            Err(why) => self.runs.refuse(reply, why),
        }
        Ok(())
    }

    async fn take_check(&mut self, phase: &RunnerPhase<'_>, reply: Reply) -> Result<(), Halt> {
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
        Ok(())
    }

    fn lose(&mut self, phase: &RunnerPhase<'_>, key: &str, why: GaveUp) -> Result<(), Halt> {
        let why = match why {
            GaveUp::Unusable(why) => Some(why),
            GaveUp::NoMoney => None,
        };
        if let Some(question) = self.comparing.remove(key) {
            if why.is_some() {
                question.keep_no_answer(phase.work, key)?;
            }
        } else if self.reading.remove(key) {
            self.left_out.push(format!("{key} gave no leads: {}", why.as_deref().unwrap_or(MONEY)));
        } else if let (Some(asked), Some(why)) = (self.asked.remove(key), why) {
            let said = format!("Two tries gave no usable answer. The last: {why}");
            self.remember(phase, key, &asked, json!({ "unchecked": { "gap": NOT_CHECKED, "why": said } }))?;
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
        None => 2,
        Some(_) => 3,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_that_was_not_checked_is_not_hidden_by_the_rejection_of_another_place() {
        let identity = |file: &str| json!({ "class": "injection", "file": file, "function": "save" });
        let entry = |key: &str, file: &str, outcome: Value| {
            let mut entry = json!({ "key": key, "fingerprint": "fp-1", "identities": [match_key(&identity(file))] });
            entry.as_object_mut().unwrap().extend(outcome.as_object().unwrap().clone());
            entry
        };
        let rejected = entry("checker-1", "a.ts", json!({ "record": { "verdict": "rejected" }, "basis": {} }));
        let unchecked = entry("checker-2", "b.ts", json!({ "unchecked": { "gap": NOT_CHECKED, "why": "no answer" } }));
        let confirmed = entry("checker-3", "c.ts", json!({ "record": { "verdict": "confirmed" }, "basis": {} }));
        let results = EarlyResults(vec![rejected, unchecked, confirmed]);
        let found_in = |files: &[&str]| -> Vec<Value> { files.iter().map(|file| json!({ "identity": identity(file) })).collect() };
        let pick = |files: &[&str]| results.pick("fp-1", &found_in(files), &OpenProblems::default());

        assert!(matches!(pick(&["a.ts", "b.ts"]), Some(Picked::Unchecked { gap: NOT_CHECKED, .. })));
        assert!(matches!(pick(&["a.ts", "b.ts", "c.ts"]), Some(Picked::Checked { key, .. }) if key == "checker-3"));
        assert!(matches!(pick(&["a.ts"]), Some(Picked::Checked { key, .. }) if key == "checker-1"));
    }
}
