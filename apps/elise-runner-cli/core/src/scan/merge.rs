use super::answer::places_of;
use super::kept_answers::keep_answer;
use super::open_checks::{problems_in, OpenProblems};
use super::phases::Halt;
use super::runner_phase::{listed, Ids, RunnerPhase};
use super::runs::{AgentRuns, Ask, GaveUp, Turn};
use super::skill_text::{between, part, read_file, RUNNER_RULES};
use super::spend::Spent;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

const MERGE_ANSWER: &str = r#"{"type":"object","properties":{"groups":{"type":"array","items":{"type":"object","properties":{"fingerprints":{"type":"array","items":{"type":"string"}},"same":{"type":"string","enum":["yes","no","unsure"]},"reason":{"type":"string"}},"required":["fingerprints","same"]}}},"required":["groups"]}"#;

type Candidates = BTreeMap<String, Vec<Value>>;

fn files_of(records: &[Value]) -> BTreeSet<&str> {
    records.iter().flat_map(places_of).filter_map(|place| place["file"].as_str()).collect()
}

fn close(candidates: &Candidates) -> Vec<Vec<String>> {
    let mut groups: Vec<(BTreeSet<&str>, Vec<String>)> = Vec::new();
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
    let mut close: Vec<Vec<String>> = groups.into_iter().map(|(_, members)| members).filter(|members| members.len() > 1).collect();
    close.sort();
    close
}

fn consolidation_rule(skill: &Path) -> Result<String, String> {
    let hunting = read_file(skill, "HUNTING.md")?;
    part(between(&hunting, "Consolidate candidate entries", "\n\n"), "rule for consolidating candidates")
}

fn prompt(skill: &Path, close: &[Vec<String>], candidates: &Candidates) -> Result<String, String> {
    let mut parts = vec![
        "You judge which candidates of a security audit are the same problem. None of them is checked yet, and you do not check them."
            .to_string(),
        RUNNER_RULES.to_string(),
        consolidation_rule(skill)?,
    ];
    for (at, group) in close.iter().enumerate() {
        let lines: Vec<String> = group
            .iter()
            .map(|fingerprint| json!({ "fingerprint": fingerprint, "records": candidates.get(fingerprint) }).to_string())
            .collect();
        parts.push(format!("Group {} shares files. One candidate on each line:\n{}", at + 1, lines.join("\n")));
    }
    parts.push("Answer with {\"groups\": [{\"fingerprints\": [\"...\", \"...\"], \"same\": \"yes|no|unsure\", \"reason\": \"...\"}]}. Say \"yes\" only for candidates of one group above that have the same root cause, so that one fix closes them all, and name each in at most one such entry. When you are not sure, say \"unsure\": all of them are then kept and checked. An empty list keeps every candidate.".to_string());
    Ok(parts.join("\n\n"))
}

fn same_ones(answer: &Value, close: &[Vec<String>]) -> Result<Vec<Vec<String>>, String> {
    let entries = answer["groups"].as_array().ok_or("groups must be a list, empty when no candidates are the same")?;
    let mut same: Vec<Vec<String>> = Vec::new();
    for entry in entries {
        match entry["same"].as_str() {
            Some("yes") => {}
            Some("no" | "unsure") => continue,
            _ => return Err("every entry of groups needs \"same\": yes, no or unsure".to_string()),
        }
        let named: BTreeSet<&str> = listed(entry, "fingerprints").collect();
        if named.len() < 2 || !close.iter().any(|group| named.iter().all(|print| group.iter().any(|known| known == print))) {
            return Err("a \"yes\" entry names two or more fingerprints of one group of the prompt".to_string());
        }
        if same.iter().flatten().any(|print| named.contains(print.as_str())) {
            return Err("a fingerprint is in two \"yes\" entries".to_string());
        }
        same.push(named.into_iter().map(str::to_string).collect());
    }
    Ok(same)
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

fn fold_new_into_one(same: &[String], open: &OpenProblems, decided: &BTreeSet<String>, candidates: &mut Candidates, ledger: &mut [Value]) {
    let known = |print: &String| open.has(print) || decided.contains(print);
    let Some(kept) = same.iter().find(|print| open.has(print)).or_else(|| same.iter().find(|print| !known(print))) else {
        return;
    };
    for copy in same.iter().filter(|print| *print != kept && !known(print)) {
        let records = candidates.remove(copy).unwrap_or_default();
        candidates.entry(kept.clone()).or_default().extend(records);
        rename(ledger, copy, kept);
    }
}

fn keep_all_for_a_resume(work: &Path, key: &str, job: &Value) -> Result<(), String> {
    keep_answer(work, key, job, &json!({ "groups": [] }), false)
}

pub(super) async fn merge_close(
    phase: &RunnerPhase<'_>,
    runs: &mut AgentRuns<'_>,
    ids: &mut Ids,
    spent: &mut Spent,
    open: &OpenProblems,
    candidates: &mut Candidates,
    ledger: &mut [Value],
) -> Result<(), Halt> {
    let close = close(candidates);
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
            Turn::Answered(reply) => match same_ones(&reply.answer, &close) {
                Ok(same) => {
                    runs.keep(&reply)?;
                    let decided = problems_in(phase.work, "decided-problems.json");
                    let decided: BTreeSet<String> =
                        decided.iter().filter_map(|problem| problem["fingerprint"].as_str()).map(str::to_string).collect();
                    for group in same {
                        fold_new_into_one(&group, open, &decided, candidates, ledger);
                    }
                }
                Err(why) => runs.refuse(reply, why),
            },
            Turn::GaveUp { why: GaveUp::Unusable(_), .. } => keep_all_for_a_resume(phase.work, &key, &job)?,
            Turn::GaveUp { why: GaveUp::NoMoney, .. } => {}
        }
    }
    Ok(())
}
