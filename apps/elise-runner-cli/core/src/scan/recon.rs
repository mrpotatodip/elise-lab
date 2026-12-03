use super::answer::{in_repo, Refused};
use super::checks::{check_after, CheckFailure};
use super::files::read_trimmed;
use super::phases::{leave_repo_index, phase_cap_halt, Halt};
use super::recon_prompt::{recon_prompt, RECON_ANSWER};
use super::route_map::RECON_LIST_FILE;
use super::runner_phase::{write_metadata, RunnerPhase};
use super::runs::{Ask, GaveUp, Turn};
use super::spend::Spent;
use crate::providers::label_of;
use serde_json::{json, Map, Value};
use std::fs;
use std::path::Path;

const RECON: &str = "recon";

pub(super) async fn recon_phase(phase: RunnerPhase<'_>, spent: &mut Spent) -> Result<(), Halt> {
    let shown = phase.begin(RECON, spent);
    let ran = map_repo(&phase, spent).await;
    phase.end(shown, spent).await;
    ran
}

async fn map_repo(phase: &RunnerPhase<'_>, spent: &mut Spent) -> Result<(), Halt> {
    let (job, work) = (phase.job, phase.work);
    leave_repo_index(job, work, phase.stop).await;
    let commit = read_trimmed(work.join("repo.sha")).unwrap_or_default();
    let prompt = recon_prompt(&phase.tools.skills.join("security-audit"), job, work, &commit)?;
    let mut runs = phase.runs(RECON, phase.cap, phase.minutes);
    runs.hold_nothing_back();
    runs.ask(Ask { key: RECON.to_string(), job: json!({ "kind": RECON }), prompt, schema: RECON_ANSWER });
    while let Some(turn) = runs.next(spent).await? {
        match turn {
            Turn::Answered(reply) => match take(phase, &reply.answer).await {
                Ok(()) => {
                    runs.keep(&reply)?;
                    return Ok(());
                }
                Err(Refused::Answer(why)) => runs.refuse(reply, why),
                Err(Refused::Environment(why)) => return Err(Halt::Failed(why)),
            },
            Turn::GaveUp { why: GaveUp::NoMoney, .. } => return Err(phase_cap_halt(RECON, phase.cap)),
            Turn::GaveUp { why: GaveUp::Unusable(why), .. } => {
                return Err(Halt::Failed(format!("The recon phase gave no usable answer after two tries. The last: {why}")))
            }
        }
    }
    Err(Halt::Failed("The recon phase ended without an answer.".to_string()))
}

fn entries_of(repo: &Path, answer: &Value) -> Result<Vec<Value>, String> {
    let mut entries =
        answer["entries"].as_array().filter(|list| !list.is_empty()).ok_or("entries must be a list with at least one entry")?.clone();
    for (at, entry) in entries.iter_mut().enumerate() {
        let named: Vec<&str> = entry["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let found: Vec<Value> = named
            .iter()
            .map(|path| path.trim_start_matches("./").trim_end_matches('/'))
            .filter(|path| in_repo(repo, path).is_some())
            .map(Value::from)
            .collect();
        if found.is_empty() {
            return Err(format!(
                "entries[{at}].paths names no file or folder of the repository: {}. Write paths from the repository's root.",
                named.join(", ")
            ));
        }
        entry["paths"] = Value::Array(found);
    }
    Ok(entries)
}

async fn take(phase: &RunnerPhase<'_>, answer: &Value) -> Result<(), Refused> {
    let (job, work) = (phase.job, phase.work);
    let out = work.join("out");
    let architecture = answer["architecture"].as_str().map(str::trim).filter(|text| !text.is_empty());
    let architecture = architecture.ok_or_else(|| Refused::Answer("architecture must be the text of the notes".to_string()))?;
    let entries = entries_of(&work.join("repo"), answer).map_err(Refused::Answer)?;
    let list = json!({ "entries": entries, "routes_left_out": answer["routes_left_out"].as_array().cloned().unwrap_or_default() });
    let write = |name: &str, text: String| {
        let path = out.join(name);
        let _ = fs::remove_file(&path);
        fs::write(path, text).map_err(|e| Refused::Environment(format!("Could not write {name}: {e}")))
    };
    write("architecture.md", format!("{architecture}\n"))?;
    write(RECON_LIST_FILE, format!("{list:#}\n"))?;
    let mut metadata = Map::new();
    for (field, value) in [
        ("run_id", job.scan_id.as_str()),
        ("repo", label_of(&job.repo).as_str()),
        ("target", "repo"),
        ("execution_policy", "sandboxed-source-and-local-only"),
        ("run_status", "in_progress"),
    ] {
        metadata.insert(field.to_string(), value.into());
    }
    write_metadata(work, metadata).map_err(Refused::Environment)?;
    check_after(phase.tools, job, work, RECON, phase.stop, false).await.map_err(|failure| match failure {
        CheckFailure::Content(why) => Refused::Answer(why),
        CheckFailure::Environment(why) => Refused::Environment(why),
    })
}
