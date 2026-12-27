use super::answer::{check_places, from_the_root};
use super::files::{append_to_log, collect, Report};
use super::hub::Hub;
use super::job::Job;
use super::partial::{PARTIAL_MONEY, PARTIAL_TIME};
use super::phases::{Halt, ScanPlace, PHASES, VALIDATED_AFTER};
use super::resume::{write_checkpoint, Resume};
use super::runner_phase::{short, write_out, Ids, RunnerPhase, MONEY};
use super::runs::{Ask, Turn};
use super::skill_text::{core_principles, read_file, RUNNER_RULES};
use super::spend::{budget_for, money, Spent};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;
use std::time::Duration;

const PROBLEMS_FILE: &str = "open-problems.json";
const ANSWERS_FILE: &str = "fix-check-answers.json";
const NOT_REACHED: &str = "not reached";
const VERIFY_ANSWER: &str = r#"{"type":"object","properties":{"answers":{"type":"array","items":{"type":"object","properties":{"fingerprint":{"type":"string"},"answer":{"type":"string","enum":["fix_seen","still_there","cant_tell"]},"file":{"type":"string"},"line":{"type":"integer"},"reason":{"type":"string"}},"required":["fingerprint","answer"]}}},"required":["answers"]}"#;

struct Problem {
    fingerprint: String,
    told: Value,
}

struct Group {
    file: Option<String>,
    problems: Vec<Problem>,
}

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Answer {
    FixSeen,
    StillThere,
    CantTell,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Answered {
    fingerprint: String,
    answer: Answer,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    line: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Said {
    answers: Vec<Value>,
}

fn groups_of(job: &Job) -> Vec<Group> {
    let handed = job.handover_files.iter().find(|file| file.name == PROBLEMS_FILE);
    let handed = handed.and_then(|file| serde_json::from_str::<Value>(&file.content).ok());
    let mut groups: Vec<Group> = Vec::new();
    for told in handed.and_then(|handed| handed["problems"].as_array().cloned()).unwrap_or_default() {
        let Some(fingerprint) = told["fingerprint"].as_str().map(str::to_string) else { continue };
        if groups.iter().any(|group| group.problems.iter().any(|known| known.fingerprint == fingerprint)) {
            continue;
        }
        let file = told["file"].as_str().map(str::to_string);
        let problem = Problem { fingerprint, told };
        match groups.iter_mut().find(|group| file.is_some() && group.file == file) {
            Some(group) => group.problems.push(problem),
            None => groups.push(Group { file, problems: vec![problem] }),
        }
    }
    groups
}

fn prompt(skill: &Path, file: Option<&str>, problems: &[Problem]) -> Result<String, String> {
    let main = read_file(skill, "SKILL.md")?;
    let listed: Vec<&Value> = problems.iter().map(|problem| &problem.told).collect();
    Ok([
        format!(
            "You verify whether problems that an earlier security audit found are fixed. Look for nothing else: report no new problem.\nThe file of these problems: {}\nThe problems: {}",
            file.unwrap_or("not recorded"),
            json!(listed)
        ),
        RUNNER_RULES.to_string(),
        core_principles(&main)?,
        "Read the code each problem points at and what controls it. Give one answer for each problem. \"fix_seen\": you can name the file and line of the code that now stops the problem, such as a guard at the place or elsewhere (middleware counts). Deleted vulnerable code counts: name the code that shows it is gone. Code that only moved is not a fix. \"still_there\": the flaw remains. \"cant_tell\": everything else, including code you could not find. Do not guess. Answer with {\"answers\": [{\"fingerprint\": \"...\", \"answer\": \"fix_seen|still_there|cant_tell\", \"file\": \"path from the repository's root\", \"line\": 1, \"reason\": \"...\"}]}: \"file\" and \"line\" with \"fix_seen\", \"reason\" with the other two.".to_string(),
    ]
    .join("\n\n"))
}

fn cant_tell(fingerprint: &str, reason: &str) -> Answered {
    Answered { fingerprint: fingerprint.to_string(), answer: Answer::CantTell, file: None, line: None, reason: Some(short(reason)) }
}

fn checked(repo: &Path, said: Answered) -> Answered {
    let Answered { fingerprint, answer, file, line, reason } = said;
    if answer != Answer::FixSeen {
        let reason = reason.map(|reason| short(&reason)).filter(|reason| !reason.is_empty());
        return Answered { fingerprint, answer, file: None, line: None, reason };
    }
    let (Some(file), Some(line)) = (file, line) else {
        return cant_tell(&fingerprint, "the answer named no file and line");
    };
    let file = from_the_root(&file).to_string();
    match check_places(repo, &json!({ "evidence": [{ "file": file, "line": line }] })) {
        Ok(()) => Answered { fingerprint, answer, file: Some(file), line: Some(line), reason: None },
        Err(why) => cant_tell(&fingerprint, &format!("the code it named does not exist: {why}")),
    }
}

fn answers_for(repo: &Path, reply: &Value, problems: &[Problem]) -> (HashMap<String, Answered>, Vec<String>) {
    let mut kept = HashMap::new();
    let mut wrong = Vec::new();
    let said = match Said::deserialize(reply) {
        Ok(said) => said.answers,
        Err(why) => return (kept, vec![why.to_string()]),
    };
    for one in &said {
        let Some(problem) = problems.iter().find(|problem| one["fingerprint"] == problem.fingerprint.as_str()) else { continue };
        match Answered::deserialize(one) {
            Ok(answered) => {
                kept.entry(problem.fingerprint.clone()).or_insert_with(|| checked(repo, answered));
            }
            Err(why) => wrong.push(format!("{}: {why}", problem.fingerprint)),
        }
    }
    (kept, wrong)
}

fn answers_in_order(groups: &[Group], answered: &HashMap<String, Answered>) -> Vec<Answered> {
    let problems = groups.iter().flat_map(|group| &group.problems);
    problems
        .map(|problem| answered.get(&problem.fingerprint).cloned().unwrap_or_else(|| cant_tell(&problem.fingerprint, NOT_REACHED)))
        .collect()
}

fn report_text(groups: &[Group], answers: &[Answered], partial_line: Option<&str>) -> String {
    let mut text = String::new();
    if let Some(first) = partial_line {
        text.push_str(&format!("{first} some problems were not reached and read can't tell.\n\n"));
    }
    text.push_str("# Fix check\n\nThis Scan verified known problems. It did not look for new problems, so run an ordinary Scan for that. It decides nothing: `fixed` is recorded by a person after the fix is merged.\n");
    let told: HashMap<&str, &Value> =
        groups.iter().flat_map(|group| &group.problems).map(|problem| (problem.fingerprint.as_str(), &problem.told)).collect();
    if answers.is_empty() {
        text.push_str("\nNo open problem was handed to this Scan.\n");
    }
    for answer in answers {
        let title = told.get(answer.fingerprint.as_str()).and_then(|told| told["title"].as_str());
        let said = match answer.answer {
            Answer::FixSeen => {
                format!("Fix seen at `{}:{}`", answer.file.as_deref().unwrap_or_default(), answer.line.unwrap_or_default())
            }
            Answer::CantTell => "Can't tell".to_string(),
            Answer::StillThere => "Still there".to_string(),
        };
        let why = answer.reason.as_deref().map(|reason| format!(": {reason}")).unwrap_or_default();
        text.push_str(&format!("\n- {}. {said}{why}", short(title.unwrap_or("Untitled"))));
    }
    text.push('\n');
    text
}

pub(super) async fn verify_fixes(
    place: ScanPlace<'_>,
    resume: Option<&Resume>,
    minute: Duration,
    on_event: super::control::OnEvent<'_>,
) -> Result<Report, String> {
    let ScanPlace { tools, agent, job, work, stop } = place;
    let cap = budget_for(job);
    let mut spent = Spent::default();
    match resume {
        Some(resume) => {
            spent.before = resume.before_usd;
            empty_out(work)?;
        }
        None => write_checkpoint(work, job, &[], 0.0),
    }
    let (phase, minutes) = PHASES.into_iter().find(|(name, _)| *name == VALIDATED_AFTER).unwrap_or(PHASES[0]);
    let hub = Hub::new();
    let step = RunnerPhase { tools, agent, job, work, minute, minutes, cap, stop, on_event, hub: &hub };
    let groups = groups_of(job);
    let shown = step.begin(phase);
    let ran = verify_groups(&step, phase, &groups, &mut spent).await;
    step.end(shown, &spent).await;
    if let Some(total) = spent.total() {
        append_to_log(work, &format!("{}\n", agent.usage_line(&total)));
    }
    let (answered, partial_line) = ran.map_err(Halt::message)?;
    let answers = answers_in_order(&groups, &answered);
    write_out(work, ANSWERS_FILE, &json!({ "answers": answers }))?;
    fs::write(work.join("out").join("REPORT.md"), report_text(&groups, &answers, partial_line))
        .map_err(|e| format!("Could not write REPORT.md: {e}"))?;
    tracing::debug!(cost_usd = money(spent.used()), "fix check answered");
    collect(work)
}

fn empty_out(work: &Path) -> Result<(), String> {
    let out = work.join("out");
    let _ = fs::remove_dir_all(&out);
    fs::create_dir_all(&out).map_err(|e| format!("Could not clear the earlier Scan's files: {e}"))
}

async fn verify_groups(
    step: &RunnerPhase<'_>,
    phase: &'static str,
    groups: &[Group],
    spent: &mut Spent,
) -> Result<(HashMap<String, Answered>, Option<&'static str>), Halt> {
    let skill = step.tools.skills.join("security-audit");
    let repo = step.work.join("repo");
    let mut runs = step.runs(phase, step.cap, step.minutes);
    let mut ids = Ids::unused_in(&[]);
    ids.reserve(runs.kept_keys());
    let mut asked: BTreeMap<String, &[Problem]> = BTreeMap::new();
    for Group { file, problems } in groups {
        let listed: Vec<&Value> = problems.iter().map(|problem| &problem.told).collect();
        let job = json!({ "kind": "verifier", "problems": listed });
        let key = runs.kept_key(&job).unwrap_or_else(|| ids.take("verifier"));
        let prompt = prompt(&skill, file.as_deref(), problems)?;
        asked.insert(key.clone(), problems);
        runs.ask(Ask { key, job, prompt, schema: VERIFY_ANSWER, files: true });
    }
    let mut answered = HashMap::new();
    let mut partial_line = None;
    loop {
        let turn = match runs.next(spent).await {
            Ok(Some(turn)) => turn,
            Ok(None) => break,
            Err(Halt::Limit { .. }) => {
                partial_line = Some(PARTIAL_TIME);
                break;
            }
            Err(failed) => return Err(failed),
        };
        let reply = match turn {
            Turn::Answered(reply) => reply,
            Turn::GaveUp { key, why } => {
                let reason = if why.gap() == MONEY {
                    partial_line = Some(PARTIAL_MONEY);
                    NOT_REACHED
                } else {
                    "the check gave no usable answer"
                };
                for problem in asked.get(&key).copied().unwrap_or_default() {
                    answered.insert(problem.fingerprint.clone(), cant_tell(&problem.fingerprint, reason));
                }
                continue;
            }
        };
        let Some(problems) = asked.get(reply.key()).copied() else { continue };
        let (mut kept, wrong) = answers_for(&repo, &reply.answer, problems);
        let missing: Vec<&str> =
            problems.iter().map(|problem| problem.fingerprint.as_str()).filter(|fingerprint| !kept.contains_key(*fingerprint)).collect();
        if !missing.is_empty() && !reply.may_keep_part() {
            let mut why = format!("there is no usable answer for {}. Answer for every problem listed", missing.join(", "));
            if !wrong.is_empty() {
                why.push_str(&format!(". Wrong shape: {}", wrong.join("; ")));
            }
            runs.refuse(reply, why);
            continue;
        }
        runs.keep(&reply)?;
        for problem in problems {
            let one =
                kept.remove(&problem.fingerprint).unwrap_or_else(|| cant_tell(&problem.fingerprint, "the check did not answer for it"));
            answered.insert(problem.fingerprint.clone(), one);
        }
        write_out(step.work, ANSWERS_FILE, &json!({ "answers": answers_in_order(groups, &answered) }))?;
    }
    Ok((answered, partial_line))
}
