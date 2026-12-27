use super::answer::{distinct, places_of, Refusals};
use super::candidates::candidates;
use super::kept_answers::keep_answer;
use super::leads::is_pointer;
use super::open_checks::{problems_in, OpenProblems};
use super::phases::Halt;
use super::runner_phase::{listed, short, Ids, RunnerPhase};
use super::runs::{AgentRuns, Ask, GaveUp, Reply, Turn};
use super::skill_text::{consolidation_rule, read_file, RUNNER_RULES};
use super::spend::Spent;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

const MERGE_ANSWER: &str = r#"{"type":"object","properties":{"groups":{"type":"array","items":{"type":"object","properties":{"fingerprints":{"type":"array","items":{"type":"string"}},"same":{"type":"string","enum":["yes","no","unsure"]},"reason":{"type":"string"}},"required":["fingerprints","same","reason"]}}},"required":["groups"]}"#;
const ANSWER_RULES: &str = "Read the code each candidate points at before you answer. Answer with {\"groups\": [{\"fingerprints\": [\"...\"], \"same\": \"yes|no|unsure\", \"reason\": \"...\"}]}. Name every fingerprint of every group above in exactly one entry, and give each entry its reason. \"yes\": two or more candidates of one group have the same root cause, so that one fix closes them all. \"no\": each candidate the entry names is its own problem. \"unsure\": you cannot tell, so they are all kept and checked.";
const NO_ANSWER: &str = "no_usable_answer";
const PROMPT_TEXT: usize = 120_000;
const LEAST_TEXT: usize = 120;
const PLACES_SHOWN: usize = 8;
const PLACES_RECORDED: usize = 5;
const TITLE_RECORDED: usize = 160;
const DECISIONS_MAX: usize = 400_000;

type Candidates = BTreeMap<String, Vec<Value>>;

#[derive(Clone, Copy)]
pub(super) struct Known<'a> {
    open: &'a OpenProblems,
    decided: &'a BTreeSet<String>,
}

impl Known<'_> {
    fn has(self, fingerprint: &str) -> bool {
        self.open.has(fingerprint) || self.decided.contains(fingerprint)
    }

    fn only_decided(self, fingerprint: &str) -> bool {
        self.decided.contains(fingerprint) && !self.open.has(fingerprint)
    }
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Same {
    Yes,
    No,
    Unsure,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    fingerprints: Vec<String>,
    same: Same,
    reason: String,
}

fn connected(candidates: &Candidates) -> Vec<Vec<String>> {
    let mut groups: Vec<(BTreeSet<String>, Vec<String>)> = Vec::new();
    for (fingerprint, records) in candidates {
        let mut files = files_of(records);
        let mut members = vec![fingerprint.clone()];
        let (touching, mut apart): (Vec<_>, Vec<_>) = groups.into_iter().partition(|(known, _)| !known.is_disjoint(&files));
        for (known, others) in touching {
            files.extend(known);
            members.extend(others);
        }
        members.sort();
        apart.push((files, members));
        groups = apart;
    }
    let mut connected: Vec<Vec<String>> = groups.into_iter().map(|(_, members)| members).filter(|members| members.len() > 1).collect();
    connected.sort();
    connected
}

fn files_of(records: &[Value]) -> BTreeSet<String> {
    records.iter().flat_map(places_of).filter_map(|place| place["file"].as_str()).map(str::to_string).collect()
}

fn path_of(record: &Value) -> Option<String> {
    if is_pointer(record) {
        return None;
    }
    let steps = record["trace"].as_array().filter(|steps| !steps.is_empty())?;
    let places: Vec<Value> = steps.iter().map(|step| json!([step["file"], step["line"]])).collect();
    Some(json!([record["proposed_verdict"], places]).to_string())
}

fn with_the_same_paths(candidates: &Candidates) -> Vec<Vec<String>> {
    let mut groups: BTreeMap<BTreeSet<String>, Vec<String>> = BTreeMap::new();
    for (fingerprint, records) in candidates {
        if let Some(paths) = records.iter().map(path_of).collect::<Option<BTreeSet<String>>>() {
            groups.entry(paths).or_default().push(fingerprint.clone());
        }
    }
    let mut same: Vec<Vec<String>> = groups.into_values().filter(|members| members.len() > 1).collect();
    same.sort();
    same
}

fn rename(ledger: &mut [Value], from: &str, to: &str) {
    for unit in ledger {
        for field in ["result_fingerprints", "unresolved"] {
            if !listed(unit, field).any(|held| held == from) {
                continue;
            }
            let mut renamed: Vec<String> = Vec::new();
            for held in listed(unit, field) {
                let held = if held == from { to } else { held };
                if !renamed.iter().any(|known| known == held) {
                    renamed.push(held.to_string());
                }
            }
            unit[field] = json!(renamed);
        }
    }
}

struct Folded {
    kept: String,
    members: Vec<String>,
}

fn fold_new_into_one(same: &[&String], known: Known<'_>, candidates: &mut Candidates, ledger: &mut [Value]) -> Option<Folded> {
    let kept = same
        .iter()
        .find(|print| known.open.has(print))
        .or_else(|| same.iter().find(|print| known.decided.contains(**print)))
        .or_else(|| same.first())?;
    let kept = (*kept).clone();
    let mut members = vec![kept.clone()];
    for copy in same.iter().filter(|print| ***print != kept && !known.has(print)) {
        let records = candidates.remove(*copy).unwrap_or_default();
        candidates.entry(kept.clone()).or_default().extend(records);
        rename(ledger, copy, &kept);
        members.push((*copy).clone());
    }
    members.sort();
    (members.len() > 1).then_some(Folded { kept, members })
}

fn records_of<'a>(candidates: &'a Candidates, fingerprint: &str) -> &'a [Value] {
    candidates.get(fingerprint).map(Vec::as_slice).unwrap_or_default()
}

fn texts_of(records: &[Value], fields: [&str; 2], max: usize) -> String {
    let texts = records.iter().filter_map(|record| record[fields[0]].as_str().or(record[fields[1]].as_str()));
    cut(&distinct(texts.map(short)).join(" | "), max)
}

fn cut(text: &str, max: usize) -> String {
    short(text).chars().take(max).collect()
}

fn places_in(records: &[Value], max: usize) -> Vec<String> {
    let places = records.iter().flat_map(places_of);
    let mut places = distinct(places.map(|place| format!("{}:{}", place["file"].as_str().unwrap_or_default(), place["line"])));
    places.truncate(max);
    places
}

fn compared(fingerprints: &[String], candidates: &Candidates) -> Vec<Value> {
    fingerprints
        .iter()
        .map(|print| {
            let records = records_of(candidates, print);
            json!({
                "fingerprint": print,
                "title": texts_of(records, ["title", "title"], TITLE_RECORDED),
                "proposed_verdict": records.first().map(|record| record["proposed_verdict"].clone()),
                "places": places_in(records, PLACES_RECORDED),
            })
        })
        .collect()
}

fn decision(by: &str, fingerprints: &[String], same: impl Serialize, reason: &str, candidates: &Candidates) -> Value {
    json!({ "by": by, "fingerprints": fingerprints, "same": same, "reason": reason, "candidates": compared(fingerprints, candidates) })
}

pub(super) fn match_key(identity: &Value) -> String {
    let mut key = identity.clone();
    if key["function"].is_string() {
        if let Some(fields) = key.as_object_mut() {
            fields.remove("quote");
        }
    }
    key.to_string()
}

fn with_the_same_identity(candidates: &Candidates) -> Vec<Vec<String>> {
    let mut groups: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (fingerprint, records) in candidates {
        let identities: BTreeSet<String> =
            records.iter().filter(|record| record["identity"].is_object()).map(|record| match_key(&record["identity"])).collect();
        if let (Some(identity), 1) = (identities.first(), identities.len()) {
            groups.entry(identity.clone()).or_default().push(fingerprint.clone());
        }
    }
    groups.into_values().filter(|members| members.len() > 1).collect()
}

fn merge_same_identity(known: Known<'_>, candidates: &mut Candidates, ledger: &mut [Value], decisions: &mut Vec<Value>) {
    for group in with_the_same_identity(candidates) {
        let mut entry = decision("code", &group, Same::Yes, "same class, file and function", candidates);
        if let Some(folded) = fold_new_into_one(&group.iter().collect::<Vec<_>>(), known, candidates, ledger) {
            entry["candidates"] = json!(listed_in(&entry["candidates"], &folded.members));
            entry["fingerprints"] = json!(folded.members);
            entry["kept"] = json!(folded.kept);
            decisions.push(entry);
        }
    }
}

fn merge_same_paths(known: Known<'_>, candidates: &mut Candidates, ledger: &mut [Value], decisions: &mut Vec<Value>) {
    for (fingerprint, _) in candidates.iter().filter(|(_, records)| records.len() > 1) {
        let mut entry = decision("code", std::slice::from_ref(fingerprint), Same::Yes, "several records under one ID", candidates);
        entry["kept"] = json!(fingerprint);
        decisions.push(entry);
    }
    for group in with_the_same_paths(candidates) {
        let mut entry = decision("code", &group, Same::Yes, "same code path and proposed verdict", candidates);
        if let Some(folded) = fold_new_into_one(&group.iter().collect::<Vec<_>>(), known, candidates, ledger) {
            entry["candidates"] = json!(listed_in(&entry["candidates"], &folded.members));
            entry["fingerprints"] = json!(folded.members);
            entry["kept"] = json!(folded.kept);
            decisions.push(entry);
        }
    }
}

fn listed_in(compared: &Value, members: &[String]) -> Vec<Value> {
    let all = compared.as_array().into_iter().flatten();
    all.filter(|one| members.iter().any(|member| one["fingerprint"] == member.as_str())).cloned().collect()
}

fn shown(fingerprint: &str, records: &[Value], text_max: usize) -> String {
    json!({
        "fingerprint": fingerprint,
        "title": texts_of(records, ["title", "title"], text_max),
        "proposed_verdict": records.first().map(|record| record["proposed_verdict"].clone()),
        "root_cause": texts_of(records, ["root_cause", "claimed_root_cause"], text_max),
        "places": places_in(records, PLACES_SHOWN),
    })
    .to_string()
}

fn prompt(skill: &Path, close: &[Vec<String>], candidates: &Candidates) -> Result<String, String> {
    let mut parts = vec![
        "You judge which candidates of a security audit are the same problem. None of them is checked yet, and you do not check them."
            .to_string(),
        RUNNER_RULES.to_string(),
        consolidation_rule(&read_file(skill, "HUNTING.md")?)?,
    ];
    let count = close.iter().map(Vec::len).sum::<usize>().max(1);
    let text_max = (PROMPT_TEXT / count / 2).max(LEAST_TEXT);
    for (at, group) in close.iter().enumerate() {
        let lines: Vec<String> = group.iter().map(|print| shown(print, records_of(candidates, print), text_max)).collect();
        parts.push(format!("Group {} shares files. One candidate on each line:\n{}", at + 1, lines.join("\n")));
    }
    parts.push(ANSWER_RULES.to_string());
    Ok(parts.join("\n\n"))
}

fn judgement(entry: &Value, close: &[Vec<String>]) -> Result<Entry, String> {
    let mut read = serde_json::from_value::<Entry>(entry.clone()).map_err(|e| e.to_string())?;
    read.fingerprints.sort();
    read.fingerprints.dedup();
    let named = &read.fingerprints;
    let least = if read.same == Same::Yes { 2 } else { 1 };
    if named.len() < least || !close.iter().any(|group| named.iter().all(|print| group.contains(print))) {
        return Err("an entry names fingerprints of one group of the prompt, and a \"yes\" entry two or more".to_string());
    }
    read.reason = short(&read.reason);
    if read.reason.is_empty() {
        return Err("every entry of groups needs a reason".to_string());
    }
    Ok(read)
}

fn named_twice(entries: &[Value]) -> BTreeSet<&str> {
    let mut seen = BTreeSet::new();
    let each = entries.iter().flat_map(|entry| listed(entry, "fingerprints").collect::<BTreeSet<_>>());
    each.filter(|print| !seen.insert(*print)).collect()
}

fn read_answer(answer: &Value, close: &[Vec<String>], mut refusals: Refusals) -> Result<(Vec<Entry>, Vec<String>), String> {
    let entries = answer["groups"].as_array().ok_or("groups must be a list")?;
    let mut judged = Vec::new();
    for (at, entry) in entries.iter().enumerate() {
        match judgement(entry, close) {
            Ok(found) => judged.push(found),
            Err(why) => {
                let named: Vec<&str> = listed(entry, "fingerprints").collect();
                refusals.refuse(format!("groups[{at}] ({}): {why}", named.join(", ")))?;
            }
        }
    }
    let twice = named_twice(entries);
    if !twice.is_empty() {
        for print in &twice {
            refusals.refuse(format!("{print} is in two entries"))?;
        }
        judged.retain(|entry| !entry.fingerprints.iter().any(|print| twice.contains(print.as_str())));
    }
    let undecided: Vec<String> =
        close.iter().flatten().filter(|print| !judged.iter().any(|found| found.fingerprints.contains(print))).cloned().collect();
    if !undecided.is_empty() {
        refusals.refuse(format!("no entry decides {}", undecided.join(", ")))?;
    }
    Ok((judged, undecided))
}

fn unjudged(by: &str, close: &[Vec<String>], outcome: &str, reason: &str, candidates: &Candidates) -> Vec<Value> {
    close.iter().map(|group| decision(by, group, outcome, reason, candidates)).collect()
}

fn apply(by: &str, entry: Entry, known: Known<'_>, candidates: &mut Candidates, ledger: &mut [Value]) -> Value {
    let mut record = decision(by, &entry.fingerprints, entry.same, &entry.reason, candidates);
    if entry.same == Same::Yes {
        let (apart, joinable): (Vec<&String>, Vec<&String>) = entry.fingerprints.iter().partition(|print| known.only_decided(print));
        if !apart.is_empty() {
            record["decided_kept_apart"] = json!(apart);
        }
        if let Some(folded) = fold_new_into_one(&joinable, known, candidates, ledger) {
            record["kept"] = json!(folded.kept);
        }
    }
    record
}

fn keep_within_the_file(decisions: &mut [Value]) {
    if json!(decisions).to_string().len() <= DECISIONS_MAX {
        return;
    }
    for entry in decisions.iter_mut().filter_map(Value::as_object_mut) {
        entry.remove("candidates");
        entry.remove("reason");
    }
}

fn decided_problems(work: &Path) -> BTreeSet<String> {
    let decided = problems_in(work, "decided-problems.json");
    decided.iter().filter_map(|problem| problem["fingerprint"].as_str()).map(str::to_string).collect()
}

fn job_of(close: &[Vec<String>], candidates: &Candidates) -> Value {
    let asked_about: Vec<Value> = close.iter().flatten().map(|print| json!([print, candidates.get(print)])).collect();
    json!({ "kind": "merge", "candidates": asked_about })
}

pub(super) struct Question {
    close: Vec<Vec<String>>,
    pub(super) job: Value,
    prompt: String,
}

enum Judged {
    NoAnswer,
    Groups { found: Vec<Entry>, undecided: Vec<String> },
}

impl Question {
    fn over(skills: &Path, candidates: &Candidates) -> Result<Option<Question>, String> {
        let close = connected(candidates);
        if close.is_empty() {
            return Ok(None);
        }
        let prompt = prompt(&skills.join("security-audit"), &close, candidates)?;
        Ok(Some(Question { job: job_of(&close, candidates), prompt, close }))
    }

    pub(super) fn about_close(skills: &Path, work: &Path, open: &OpenProblems, ledger: &[Value]) -> Option<Question> {
        let decided = decided_problems(work);
        let known = Known { open, decided: &decided };
        let (mut candidates, mut ledger) = (candidates(work, ledger), ledger.to_vec());
        merge_same_identity(known, &mut candidates, &mut ledger, &mut Vec::new());
        merge_same_paths(known, &mut candidates, &mut ledger, &mut Vec::new());
        Question::over(skills, &candidates).ok().flatten()
    }

    pub(super) fn ask(&self, key: &str) -> Ask {
        Ask { key: key.to_string(), job: self.job.clone(), prompt: self.prompt.clone(), schema: MERGE_ANSWER, files: true }
    }

    fn read(&self, reply: &Reply) -> Result<Judged, String> {
        if reply.is_saved() && reply.answer[NO_ANSWER] == true {
            return Ok(Judged::NoAnswer);
        }
        let (found, undecided) = read_answer(&reply.answer, &self.close, Refusals::new(reply.may_keep_part()))?;
        Ok(Judged::Groups { found, undecided })
    }

    pub(super) fn check(&self, reply: &Reply) -> Result<(), String> {
        self.read(reply).map(|_| ())
    }

    pub(super) fn keep_no_answer(&self, work: &Path, key: &str) -> Result<(), String> {
        keep_answer(work, key, &self.job, &json!({ "groups": [], NO_ANSWER: true }), false)
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn merge_close(
    phase: &RunnerPhase<'_>,
    runs: &mut AgentRuns<'_>,
    ids: &mut Ids,
    spent: &mut Spent,
    open: &OpenProblems,
    candidates: &mut Candidates,
    ledger: &mut [Value],
    decisions: &mut Vec<Value>,
) -> Result<(), Halt> {
    let decided = decided_problems(phase.work);
    let known = Known { open, decided: &decided };
    merge_same_identity(known, candidates, ledger, decisions);
    merge_same_paths(known, candidates, ledger, decisions);
    let Some(question) = Question::over(&phase.tools.skills, candidates)? else {
        keep_within_the_file(decisions);
        return Ok(());
    };
    let close = &question.close;
    let key = runs.kept_key(&question.job).unwrap_or_else(|| ids.take("merge"));
    runs.ask(question.ask(&key));
    while let Some(turn) = runs.next(spent).await? {
        match turn {
            Turn::Answered(reply) => match question.read(&reply) {
                Ok(Judged::NoAnswer) => {
                    decisions.extend(unjudged(&key, close, NO_ANSWER, "no run gave an answer that could be used", candidates));
                }
                Ok(Judged::Groups { found, undecided }) => {
                    runs.keep(&reply)?;
                    let left: Vec<Vec<String>> = Some(undecided).filter(|prints| !prints.is_empty()).into_iter().collect();
                    let reason = "the answer did not decide these, so they are kept apart";
                    let kept_apart = unjudged(&key, &left, "not_decided", reason, candidates);
                    decisions.extend(found.into_iter().map(|entry| apply(&key, entry, known, candidates, ledger)));
                    decisions.extend(kept_apart);
                }
                Err(why) => runs.refuse(reply, why),
            },
            Turn::GaveUp { why: GaveUp::Unusable(why), .. } => {
                question.keep_no_answer(phase.work, &key)?;
                decisions.extend(unjudged(&key, close, NO_ANSWER, &short(&why), candidates));
            }
            Turn::GaveUp { why: GaveUp::NoMoney, .. } => {
                decisions.extend(unjudged(&key, close, "money_exhausted", "no money was left for the merge run", candidates));
            }
        }
    }
    keep_within_the_file(decisions);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidates_in_one_function_group_even_when_their_quoted_code_differs() {
        let record = |quote: &str| json!({"identity": {"class": "injection", "file": "a.ts", "function": "save", "quote": quote}});
        let mut candidates = Candidates::new();
        candidates.insert("one".to_string(), vec![record("x(1)")]);
        candidates.insert("two".to_string(), vec![record("y(2)")]);
        assert_eq!(with_the_same_identity(&candidates), vec![vec!["one".to_string(), "two".to_string()]]);
    }
}
