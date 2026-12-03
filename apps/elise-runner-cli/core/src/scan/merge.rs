use super::answer::{places_of, Refusals};
use super::kept_answers::keep_answer;
use super::open_checks::{problems_in, OpenProblems};
use super::phases::Halt;
use super::runner_phase::{listed, short, Ids, RunnerPhase};
use super::runs::{AgentRuns, Ask, GaveUp, Turn};
use super::skill_text::{consolidation_rule, read_file, RUNNER_RULES};
use super::spend::Spent;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

const MERGE_ANSWER: &str = r#"{"type":"object","properties":{"groups":{"type":"array","items":{"type":"object","properties":{"fingerprints":{"type":"array","items":{"type":"string"}},"same":{"type":"string","enum":["yes","no","unsure"]},"reason":{"type":"string"}},"required":["fingerprints","same","reason"]}}},"required":["groups"]}"#;
const ANSWER_RULES: &str = "Read the code each candidate points at before you answer. Answer with {\"groups\": [{\"fingerprints\": [\"...\"], \"same\": \"yes|no|unsure\", \"reason\": \"...\"}]}. Name every fingerprint of every group above in exactly one entry, and give each entry its reason. \"yes\": two or more candidates of one group have the same root cause, so that one fix closes them all. \"no\": each candidate the entry names is its own problem. \"unsure\": you cannot tell, so they are all kept and checked.";
const NO_ANSWER: &str = "no_usable_answer";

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
}

struct Judged {
    fingerprints: Vec<String>,
    same: &'static str,
    reason: String,
}

fn connected<K: Ord>(candidates: &Candidates, keys_of: impl Fn(&[Value]) -> BTreeSet<K>) -> Vec<Vec<String>> {
    let mut groups: Vec<(BTreeSet<K>, Vec<String>)> = Vec::new();
    for (fingerprint, records) in candidates {
        let mut keys = keys_of(records);
        let mut members = vec![fingerprint.clone()];
        let (touching, mut apart): (Vec<_>, Vec<_>) = groups.into_iter().partition(|(known, _)| !known.is_disjoint(&keys));
        for (known, others) in touching {
            keys.extend(known);
            members.extend(others);
        }
        members.sort();
        apart.push((keys, members));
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
    let steps = record["trace"].as_array().filter(|steps| !steps.is_empty())?;
    let places: Vec<Value> = steps.iter().map(|step| json!([step["file"], step["line"]])).collect();
    Some(json!([record["proposed_verdict"], places]).to_string())
}

fn paths_of(records: &[Value]) -> BTreeSet<String> {
    records.iter().filter_map(path_of).collect()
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

fn fold_new_into_one(same: &[String], known: Known<'_>, candidates: &mut Candidates, ledger: &mut [Value]) -> Option<String> {
    let kept = same
        .iter()
        .find(|print| known.open.has(print))
        .or_else(|| same.iter().find(|print| known.decided.contains(*print)))
        .or_else(|| same.first())?;
    let copies: Vec<&String> = same.iter().filter(|print| *print != kept && !known.has(print)).collect();
    for copy in &copies {
        let records = candidates.remove(*copy).unwrap_or_default();
        candidates.entry(kept.clone()).or_default().extend(records);
        rename(ledger, copy, kept);
    }
    (!copies.is_empty()).then(|| kept.clone())
}

fn by_code(fingerprints: &[String], reason: &str, kept: &str) -> Value {
    json!({ "by": "code", "fingerprints": fingerprints, "same": "yes", "reason": reason, "kept": kept })
}

fn merge_same_paths(known: Known<'_>, candidates: &mut Candidates, ledger: &mut [Value], decisions: &mut Vec<Value>) {
    for (fingerprint, _) in candidates.iter().filter(|(_, records)| records.len() > 1) {
        decisions.push(by_code(std::slice::from_ref(fingerprint), "several records under one ID", fingerprint));
    }
    for group in connected(candidates, paths_of) {
        if let Some(kept) = fold_new_into_one(&group, known, candidates, ledger) {
            decisions.push(by_code(&group, "same code path and proposed verdict", &kept));
        }
    }
}

fn shown(fingerprint: &str, records: &[Value]) -> String {
    let first = records.first().cloned().unwrap_or_default();
    let places: BTreeSet<String> = records
        .iter()
        .flat_map(places_of)
        .map(|place| format!("{}:{}", place["file"].as_str().unwrap_or_default(), place["line"]))
        .collect();
    let cause = first["root_cause"].as_str().or(first["claimed_root_cause"].as_str()).unwrap_or_default();
    json!({
        "fingerprint": fingerprint,
        "title": short(first["title"].as_str().unwrap_or_default()),
        "proposed_verdict": first["proposed_verdict"],
        "root_cause": short(cause),
        "places": places,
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
    for (at, group) in close.iter().enumerate() {
        let lines: Vec<String> =
            group.iter().map(|print| shown(print, candidates.get(print).map(Vec::as_slice).unwrap_or_default())).collect();
        parts.push(format!("Group {} shares files. One candidate on each line:\n{}", at + 1, lines.join("\n")));
    }
    parts.push(ANSWER_RULES.to_string());
    Ok(parts.join("\n\n"))
}

fn judgement(entry: &Value, close: &[Vec<String>], judged: &[Judged]) -> Result<Judged, String> {
    let same = ["yes", "no", "unsure"].into_iter().find(|known| entry["same"] == *known);
    let same = same.ok_or("every entry of groups needs \"same\": yes, no or unsure")?;
    let named: BTreeSet<&str> = listed(entry, "fingerprints").collect();
    let least = if same == "yes" { 2 } else { 1 };
    if named.len() < least || !close.iter().any(|group| named.iter().all(|print| group.iter().any(|known| known == print))) {
        return Err("an entry names fingerprints of one group of the prompt, and a \"yes\" entry two or more".to_string());
    }
    if judged.iter().flat_map(|earlier| &earlier.fingerprints).any(|print| named.contains(print.as_str())) {
        return Err("a fingerprint is in two entries".to_string());
    }
    let reason = short(entry["reason"].as_str().unwrap_or_default());
    if reason.is_empty() {
        return Err("every entry of groups needs a reason".to_string());
    }
    Ok(Judged { fingerprints: named.into_iter().map(str::to_string).collect(), same, reason })
}

fn read_answer(answer: &Value, close: &[Vec<String>], mut refusals: Refusals) -> Result<(Vec<Judged>, Vec<String>), String> {
    let entries = answer["groups"].as_array().ok_or("groups must be a list")?;
    let mut judged = Vec::new();
    for entry in entries {
        match judgement(entry, close, &judged) {
            Ok(found) => judged.push(found),
            Err(why) => refusals.refuse(why)?,
        }
    }
    let undecided: Vec<String> =
        close.iter().flatten().filter(|print| !judged.iter().any(|found| found.fingerprints.contains(print))).cloned().collect();
    if !undecided.is_empty() {
        refusals.refuse(format!("no entry decides {}", undecided.join(", ")))?;
    }
    Ok((judged, undecided))
}

fn unjudged(by: &str, close: &[Vec<String>], outcome: &str, reason: &str) -> Vec<Value> {
    close.iter().map(|group| json!({ "by": by, "fingerprints": group, "same": outcome, "reason": reason })).collect()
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
    let decided = problems_in(phase.work, "decided-problems.json");
    let decided: BTreeSet<String> = decided.iter().filter_map(|problem| problem["fingerprint"].as_str()).map(str::to_string).collect();
    let known = Known { open, decided: &decided };
    merge_same_paths(known, candidates, ledger, decisions);
    let close = connected(candidates, files_of);
    if close.is_empty() {
        return Ok(());
    }
    let judged: Vec<Value> = close.iter().flatten().map(|print| json!([print, candidates.get(print)])).collect();
    let job = json!({ "kind": "merge", "candidates": judged });
    let key = runs.kept_key(&job).unwrap_or_else(|| ids.take("merge"));
    let prompt = prompt(&phase.tools.skills.join("security-audit"), &close, candidates)?;
    runs.ask(Ask { key: key.clone(), job: job.clone(), prompt, schema: MERGE_ANSWER });
    while let Some(turn) = runs.next(spent).await? {
        match turn {
            Turn::Answered(reply) if reply.is_saved() && reply.answer[NO_ANSWER] == true => {
                decisions.extend(unjudged(&key, &close, NO_ANSWER, "no run gave an answer that could be used"));
            }
            Turn::Answered(reply) => match read_answer(&reply.answer, &close, Refusals::new(reply.may_keep_part())) {
                Ok((found, undecided)) => {
                    runs.keep(&reply)?;
                    for one in found {
                        let mut entry = json!({ "by": key, "fingerprints": one.fingerprints, "same": one.same, "reason": one.reason });
                        if one.same == "yes" {
                            if let Some(kept) = fold_new_into_one(&one.fingerprints, known, candidates, ledger) {
                                entry["kept"] = json!(kept);
                            }
                        }
                        decisions.push(entry);
                    }
                    if !undecided.is_empty() {
                        let reason = "the answer did not decide these, so they are kept apart";
                        decisions.extend(unjudged(&key, &[undecided], "not_decided", reason));
                    }
                }
                Err(why) => runs.refuse(reply, why),
            },
            Turn::GaveUp { why: GaveUp::Unusable(why), .. } => {
                keep_answer(phase.work, &key, &job, &json!({ "groups": [], NO_ANSWER: true }), false)?;
                decisions.extend(unjudged(&key, &close, NO_ANSWER, &short(&why)));
            }
            Turn::GaveUp { why: GaveUp::NoMoney, .. } => {
                decisions.extend(unjudged(&key, &close, "money_exhausted", "no money was left for the merge run"));
            }
        }
    }
    Ok(())
}
