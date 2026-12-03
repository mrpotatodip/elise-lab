use super::fixes::agent_text;
use super::job::Job;
use super::phases::Halt;
use super::runner_phase::{write_out, Ids, RunnerPhase};
use super::runs::{AgentRuns, Ask, Turn};
use super::skill_text::{between, part, read_file, RUNNER_RULES};
use super::spend::Spent;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;

const PROBLEMS_FILE: &str = "open-problems.json";
const CHECKS_FILE: &str = "open-problem-checks.json";
const ANSWERS: [&str; 3] = ["still_there", "gone", "not_reached"];
const NOT_REACHED: &str = ANSWERS[2];
const LOOK_ANSWER: &str = r#"{"type":"object","properties":{"fingerprint":{"type":"string"},"answer":{"type":"string","enum":["still_there","gone","not_reached"]},"reason":{"type":"string"}},"required":["fingerprint","answer"]}"#;

pub(super) fn problems_in(work: &Path, file: &str) -> Vec<Value> {
    let handed = agent_text(&work.join("out").join(file)).and_then(|text| serde_json::from_str::<Value>(&text).ok());
    handed.and_then(|handed| handed["problems"].as_array().cloned()).unwrap_or_default()
}

fn answer_of_verdict(record: &Value) -> &'static str {
    if record["verdict"] == "rejected" {
        "gone"
    } else {
        "still_there"
    }
}

#[derive(Default)]
pub(super) struct OpenProblems {
    listed: Vec<(String, Value)>,
    looked: BTreeMap<String, &'static str>,
    pub(super) unanswered: BTreeMap<String, &'static str>,
}

impl OpenProblems {
    pub(super) fn read(work: &Path) -> OpenProblems {
        let mut listed: Vec<(String, Value)> = Vec::new();
        for problem in problems_in(work, PROBLEMS_FILE) {
            let Some(fingerprint) = problem["fingerprint"].as_str().map(str::to_string) else {
                continue;
            };
            if !listed.iter().any(|(known, _)| *known == fingerprint) {
                listed.push((fingerprint, problem));
            }
        }
        OpenProblems { listed, ..OpenProblems::default() }
    }

    pub(super) fn get(&self, fingerprint: &str) -> Option<&Value> {
        self.listed.iter().find(|(known, _)| known == fingerprint).map(|(_, problem)| problem)
    }

    pub(super) fn has(&self, fingerprint: &str) -> bool {
        self.get(fingerprint).is_some()
    }

    pub(super) fn write(&self, work: &Path, checked_candidates: &BTreeMap<String, Value>) -> Result<(), String> {
        if self.listed.is_empty() {
            return Ok(());
        }
        let checks: Vec<Value> = self
            .listed
            .iter()
            .map(|(fingerprint, _)| {
                let by_its_checker = checked_candidates.get(fingerprint).map(answer_of_verdict);
                let answer = by_its_checker.or_else(|| self.looked.get(fingerprint).copied()).unwrap_or(NOT_REACHED);
                json!({ "fingerprint": fingerprint, "answer": answer })
            })
            .collect();
        write_out(work, CHECKS_FILE, &json!({ "checks": checks }))
    }
}

fn prompt(skill: &Path, job: &Job, work: &Path, fingerprint: &str, problem: &Value) -> Result<String, String> {
    let main = read_file(skill, "SKILL.md")?;
    let mut parts = vec![
        format!(
            "You look again at one open problem that an earlier security audit of this branch found. Tell whether the code still has it.\nOpen problem fingerprint: {fingerprint}\nThe problem: {problem}"
        ),
        RUNNER_RULES.to_string(),
    ];
    if !job.scope_paths.is_empty() {
        parts.push(format!(
            "This audit covers only these folders: {}. Read this problem's code wherever it is.",
            job.scope_paths.join(", ")
        ));
    }
    parts.push(part(between(&main, "## Core principles", "## Full audit workflow"), "core principles")?);
    if let Some(architecture) = agent_text(&work.join("out").join("architecture.md")) {
        parts.push(format!("The architecture notes of this audit:\n{}", architecture.trim()));
    }
    parts.push(format!(
        "This is a short check: read the code the problem points at and what controls it, and no more. Answer with {{\"fingerprint\": \"{fingerprint}\", \"answer\": \"still_there|gone|not_reached\", \"reason\": \"...\"}}: \"still_there\" when you looked and it is present, \"gone\" when you looked and it is not, \"not_reached\" when you could not tell. Do not guess: \"gone\" needs you to have read the code it pointed at."
    ));
    Ok(parts.join("\n\n"))
}

pub(super) async fn look_again(
    phase: &RunnerPhase<'_>,
    runs: &mut AgentRuns<'_>,
    ids: &mut Ids,
    spent: &mut Spent,
    open: &mut OpenProblems,
    candidates: &BTreeMap<String, Vec<Value>>,
    records: &BTreeMap<String, Value>,
) -> Result<(), Halt> {
    let skill = phase.tools.skills.join("security-audit");
    let mut asked: BTreeMap<String, String> = BTreeMap::new();
    for (fingerprint, problem) in open.listed.iter().filter(|(fingerprint, _)| !candidates.contains_key(fingerprint)) {
        let job = json!({ "kind": "open-checker", "problem": problem });
        let key = runs.kept_key(&job).unwrap_or_else(|| ids.take("open-checker"));
        let prompt = prompt(&skill, phase.job, phase.work, fingerprint, problem)?;
        asked.insert(key.clone(), fingerprint.clone());
        runs.ask(Ask { key, job, prompt, schema: LOOK_ANSWER });
    }
    while let Some(turn) = runs.next(spent).await? {
        let reply = match turn {
            Turn::Answered(reply) => reply,
            Turn::GaveUp { key, why } => {
                if let Some(fingerprint) = asked.get(&key) {
                    open.unanswered.insert(fingerprint.clone(), why.gap());
                }
                continue;
            }
        };
        let Some(fingerprint) = asked.get(reply.key()) else { continue };
        let answer = ANSWERS.into_iter().find(|known| reply.answer["answer"] == *known);
        match answer.filter(|_| reply.answer["fingerprint"] == fingerprint.as_str()) {
            Some(answer) => {
                runs.keep(&reply)?;
                open.looked.insert(fingerprint.clone(), answer);
                open.write(phase.work, records)?;
            }
            None => {
                let why = format!("fingerprint must be {fingerprint} and answer one of {}", ANSWERS.join(", "));
                runs.refuse(reply, why);
            }
        }
    }
    Ok(())
}
