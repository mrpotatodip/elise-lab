use super::answer::{distinct, from_the_root, in_repo, Refusals, Refused};
use super::checks::{check_after, CheckFailure};
use super::early_check::EarlyChecks;
use super::files::{read_trimmed, LIVE_FINDINGS_FILE};
use super::phases::{leave_repo_index, phase_cap_halt, Halt};
use super::recon_prompt::{recon_prompt, RECON_ANSWER};
use super::route_map::RECON_LIST_FILE;
use super::runner_phase::{note_refused, write_metadata, RunnerPhase};
use super::runs::{Ask, GaveUp, Turn};
use super::spend::{money, Spent};
use crate::live;
use crate::providers::label_of;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::Path;

const RECON: &str = "recon";

const SHARE_BESIDE_EARLY_CHECKS: f64 = 0.4;

pub(super) async fn recon_phase(phase: RunnerPhase<'_>, spent: &mut Spent, early: &mut EarlyChecks<'_>) -> Result<(), Halt> {
    let shown = phase.begin(RECON);
    let pushing = live::follow(&phase.work.join("out").join(LIVE_FINDINGS_FILE));
    let ran = map_repo(&phase, spent, early).await;
    if let Some(pushing) = pushing {
        pushing.finish().await;
    }
    phase.end(shown, spent).await;
    ran
}

async fn map_repo(phase: &RunnerPhase<'_>, spent: &mut Spent, early: &mut EarlyChecks<'_>) -> Result<(), Halt> {
    let (job, work) = (phase.job, phase.work);
    leave_repo_index(job, work, phase.stop).await;
    let commit = read_trimmed(work.join("repo.sha")).unwrap_or_default();
    let prompt = recon_prompt(&phase.tools.skills.join("security-audit"), job, work, &commit)?;
    let mut runs = phase.runs(RECON, phase.cap, phase.minutes);
    runs.hold_nothing_back();
    if early.run_beside() {
        runs.keep_each_run_within(money(phase.cap * SHARE_BESIDE_EARLY_CHECKS));
    }
    runs.ask(Ask { key: RECON.to_string(), job: json!({ "kind": RECON }), prompt, schema: RECON_ANSWER, files: true });
    while let Some(turn) = early.next_turn(phase, &mut runs, spent).await? {
        match turn {
            Turn::Answered(reply) => match take(phase, &reply.answer, Refusals::new(reply.may_keep_part())).await {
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

#[derive(Deserialize, Serialize)]
struct Entry {
    surface: String,
    boundary: String,
    subsystem: String,
    paths: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    classes: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    companions: Option<Vec<String>>,
}

fn is_reference(text: &str) -> bool {
    !text.is_empty() && text.trim() == text && !text.chars().any(char::is_control)
}

fn references(field: &str, list: Option<Vec<String>>) -> Result<Option<Vec<String>>, String> {
    let Some(list) = list else {
        return Ok(None);
    };
    if !list.iter().all(|text| is_reference(text)) {
        return Err(format!(".{field} must hold names with no empty text, line break or space at either end"));
    }
    Ok(Some(distinct(list.into_iter())))
}

fn entry_of(repo: &Path, entry: &Value) -> Result<Value, String> {
    let mut entry = serde_json::from_value::<Entry>(entry.clone()).map_err(|e| format!(": {e}"))?;
    for (field, text) in [("surface", &entry.surface), ("boundary", &entry.boundary), ("subsystem", &entry.subsystem)] {
        if !is_reference(text) {
            return Err(format!(".{field} must be one line of text with no space at either end"));
        }
    }
    let found =
        distinct(entry.paths.iter().map(|path| from_the_root(path)).filter(|path| in_repo(repo, path).is_some()).map(str::to_string));
    if found.is_empty() {
        return Err(format!(
            ".paths names no file or folder of the repository: {}. Write paths from the repository's root.",
            entry.paths.join(", ")
        ));
    }
    entry.paths = found;
    entry.classes = references("classes", entry.classes)?;
    if entry.classes.as_ref().is_some_and(Vec::is_empty) {
        return Err(".classes needs at least one attack class, or leave it out".to_string());
    }
    entry.companions = references("companions", entry.companions)?;
    serde_json::to_value(entry).map_err(|e| format!(": {e}"))
}

fn entries_of(repo: &Path, answer: &Value, refusals: &mut Refusals) -> Result<Vec<Value>, String> {
    let list = answer["entries"].as_array().filter(|list| !list.is_empty()).ok_or("entries must be a list with at least one entry")?;
    let mut kept = Vec::new();
    for (at, entry) in list.iter().enumerate() {
        match entry_of(repo, entry) {
            Ok(entry) => kept.push(entry),
            Err(why) => refusals.refuse(format!("entries[{at}]{why}"))?,
        }
    }
    if kept.is_empty() {
        return Err(refusals.list.join(" "));
    }
    Ok(kept)
}

async fn take(phase: &RunnerPhase<'_>, answer: &Value, mut refusals: Refusals) -> Result<(), Refused> {
    let (job, work) = (phase.job, phase.work);
    let out = work.join("out");
    let architecture = answer["architecture"].as_str().map(str::trim).filter(|text| !text.is_empty());
    let architecture = architecture.ok_or_else(|| Refused::Answer("architecture must be the text of the notes".to_string()))?;
    let entries = entries_of(&work.join("repo"), answer, &mut refusals).map_err(Refused::Answer)?;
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
    })?;
    note_refused(work, refusals.list).map_err(Refused::Environment)
}
