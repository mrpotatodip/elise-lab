use super::answer::{check_places, from_the_root};
use super::files::{append_to_log, collect, Report};
use super::job::Job;
use super::phases::{Halt, ScanPlace, PHASES, VALIDATED_AFTER};
use super::resume::{write_checkpoint, Resume};
use super::runner_phase::{short, write_out, Ids, RunnerPhase, MONEY};
use super::runs::{Ask, Turn};
use super::skill_text::{core_principles, read_file, RUNNER_RULES};
use super::spend::{budget_for, money, Spent};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;
use std::time::Duration;

const PROBLEMS_FILE: &str = "open-problems.json";
const ANSWERS_FILE: &str = "fix-check-answers.json";
const FIX_SEEN: &str = "fix_seen";
const CANT_TELL: &str = "cant_tell";
const ANSWERS: [&str; 3] = [FIX_SEEN, "still_there", CANT_TELL];
const NOT_REACHED: &str = "not reached";
const VERIFY_ANSWER: &str = r#"{"type":"object","properties":{"answers":{"type":"array","items":{"type":"object","properties":{"fingerprint":{"type":"string"},"answer":{"type":"string","enum":["fix_seen","still_there","cant_tell"]},"file":{"type":"string"},"line":{"type":"integer"},"reason":{"type":"string"}},"required":["fingerprint","answer"]}}},"required":["answers"]}"#;

struct Problem {
    fingerprint: String,
    told: Value,
}

fn groups_of(job: &Job) -> Vec<(Option<String>, Vec<Problem>)> {
    let handed = job.handover_files.iter().find(|file| file.name == PROBLEMS_FILE);
    let handed = handed.and_then(|file| serde_json::from_str::<Value>(&file.content).ok());
    let mut groups: Vec<(Option<String>, Vec<Problem>)> = Vec::new();
    for told in handed.and_then(|handed| handed["problems"].as_array().cloned()).unwrap_or_default() {
        let Some(fingerprint) = told["fingerprint"].as_str().map(str::to_string) else { continue };
        if groups.iter().any(|(_, problems)| problems.iter().any(|known| known.fingerprint == fingerprint)) {
            continue;
        }
        let file = told["file"].as_str().map(str::to_string);
        let problem = Problem { fingerprint, told };
        match groups.iter_mut().find(|(known, _)| file.is_some() && *known == file) {
            Some((_, problems)) => problems.push(problem),
            None => groups.push((file, vec![problem])),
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

fn cant_tell(fingerprint: &str, reason: &str) -> Value {
    json!({ "fingerprint": fingerprint, "answer": CANT_TELL, "reason": short(reason) })
}

fn checked(repo: &Path, fingerprint: &str, said: &Value) -> Option<Value> {
    let answer = ANSWERS.into_iter().find(|known| said["answer"] == *known)?;
    if answer != FIX_SEEN {
        let reason = short(said["reason"].as_str().unwrap_or_default());
        let mut kept = json!({ "fingerprint": fingerprint, "answer": answer });
        if !reason.is_empty() {
            kept["reason"] = reason.into();
        }
        return Some(kept);
    }
    let (Some(file), Some(line)) = (said["file"].as_str(), said["line"].as_u64()) else {
        return Some(cant_tell(fingerprint, "the answer named no file and line"));
    };
    let file = from_the_root(file);
    Some(match check_places(repo, &json!({ "evidence": [{ "file": file, "line": line }] })) {
        Ok(()) => json!({ "fingerprint": fingerprint, "answer": FIX_SEEN, "file": file, "line": line }),
        Err(why) => cant_tell(fingerprint, &format!("the code it named does not exist: {why}")),
    })
}

fn answers_in_order(groups: &[(Option<String>, Vec<Problem>)], answered: &HashMap<String, Value>) -> Vec<Value> {
    let problems = groups.iter().flat_map(|(_, problems)| problems);
    problems
        .map(|problem| answered.get(&problem.fingerprint).cloned().unwrap_or_else(|| cant_tell(&problem.fingerprint, NOT_REACHED)))
        .collect()
}

fn report_text(groups: &[(Option<String>, Vec<Problem>)], answers: &[Value], short_of: Option<&str>) -> String {
    let mut text = String::new();
    if let Some(first) = short_of {
        text.push_str(&format!("{first} some problems were not reached and read can't tell.\n\n"));
    }
    text.push_str("# Fix check\n\nThis Scan verified known problems. It did not look for new problems, so run an ordinary Scan for that. It decides nothing: `fixed` is recorded by a person after the fix is merged.\n");
    let told: HashMap<&str, &Value> =
        groups.iter().flat_map(|(_, problems)| problems).map(|problem| (problem.fingerprint.as_str(), &problem.told)).collect();
    if answers.is_empty() {
        text.push_str("\nNo open problem was handed to this Scan.\n");
    }
    for answer in answers {
        let title = answer["fingerprint"].as_str().and_then(|fingerprint| told.get(fingerprint)).and_then(|told| told["title"].as_str());
        let said = match answer["answer"].as_str() {
            Some(FIX_SEEN) => format!("Fix seen at `{}:{}`", answer["file"].as_str().unwrap_or_default(), answer["line"]),
            Some(CANT_TELL) => "Can't tell".to_string(),
            _ => "Still there".to_string(),
        };
        let why = answer["reason"].as_str().map(|reason| format!(": {reason}")).unwrap_or_default();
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
        Some(resume) => spent.before = resume.before_usd,
        None => write_checkpoint(work, job, &[], 0.0),
    }
    let (phase, minutes) = PHASES.into_iter().find(|(name, _)| *name == VALIDATED_AFTER).unwrap_or(PHASES[0]);
    let step = RunnerPhase { tools, agent, job, work, minute, minutes, cap, stop, on_event };
    let groups = groups_of(job);
    let shown = step.begin(phase, &spent);
    let ran = verify_groups(&step, phase, &groups, &mut spent).await;
    step.end(shown, &spent).await;
    if let Some(total) = spent.total() {
        append_to_log(work, &format!("{}\n", agent.usage_line(&total)));
    }
    let (answered, short_of) = ran.map_err(Halt::message)?;
    let answers = answers_in_order(&groups, &answered);
    write_out(work, ANSWERS_FILE, &json!({ "answers": answers }))?;
    fs::write(work.join("out").join("REPORT.md"), report_text(&groups, &answers, short_of))
        .map_err(|e| format!("Could not write REPORT.md: {e}"))?;
    tracing::debug!(cost_usd = money(spent.used()), "fix check answered");
    collect(work)
}

async fn verify_groups(
    step: &RunnerPhase<'_>,
    phase: &'static str,
    groups: &[(Option<String>, Vec<Problem>)],
    spent: &mut Spent,
) -> Result<(HashMap<String, Value>, Option<&'static str>), Halt> {
    let skill = step.tools.skills.join("security-audit");
    let repo = step.work.join("repo");
    let mut runs = step.runs(phase, step.cap, step.minutes);
    let mut ids = Ids::unused_in(&[]);
    ids.reserve(runs.kept_keys());
    let mut asked: BTreeMap<String, &[Problem]> = BTreeMap::new();
    for (file, problems) in groups {
        let listed: Vec<&Value> = problems.iter().map(|problem| &problem.told).collect();
        let job = json!({ "kind": "verifier", "problems": listed });
        let key = runs.kept_key(&job).unwrap_or_else(|| ids.take("verifier"));
        let prompt = prompt(&skill, file.as_deref(), problems)?;
        asked.insert(key.clone(), problems);
        runs.ask(Ask { key, job, prompt, schema: VERIFY_ANSWER });
    }
    let mut answered = HashMap::new();
    let mut short_of = None;
    loop {
        let turn = match runs.next(spent).await {
            Ok(Some(turn)) => turn,
            Ok(None) => break,
            Err(Halt::Limit { .. }) => {
                short_of = Some("PARTIAL: a phase ran out of time;");
                break;
            }
            Err(failed) => return Err(failed),
        };
        let reply = match turn {
            Turn::Answered(reply) => reply,
            Turn::GaveUp { key, why } => {
                let reason = if why.gap() == MONEY {
                    short_of = Some("PARTIAL: money ran out;");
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
        let said = reply.answer["answers"].as_array();
        let kept: Vec<(&str, Option<Value>)> = problems
            .iter()
            .map(|problem| {
                let fingerprint = problem.fingerprint.as_str();
                let one = said.and_then(|said| said.iter().find(|one| one["fingerprint"] == fingerprint));
                (fingerprint, one.and_then(|one| checked(&repo, fingerprint, one)))
            })
            .collect();
        let missing: Vec<&str> = kept.iter().filter(|(_, one)| one.is_none()).map(|(fingerprint, _)| *fingerprint).collect();
        if !missing.is_empty() && !reply.may_keep_part() {
            let why = format!("there is no usable answer for {}. Answer for every problem listed", missing.join(", "));
            runs.refuse(reply, why);
            continue;
        }
        runs.keep(&reply)?;
        for (fingerprint, one) in kept {
            let one = one.unwrap_or_else(|| cant_tell(fingerprint, "the check did not answer for it"));
            answered.insert(fingerprint.to_string(), one);
        }
        write_out(step.work, ANSWERS_FILE, &json!({ "answers": answers_in_order(groups, &answered) }))?;
    }
    Ok((answered, short_of))
}
