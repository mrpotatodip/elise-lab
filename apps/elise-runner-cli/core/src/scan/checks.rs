use super::control::{Stop, STOPPED};
use super::details::write_scan_details;
use super::files::tail;
use super::fixes::fix_findings;
use super::hunter_prompt::capped;
use super::job::Job;
use super::phases::{leave_hunt_packs, VALIDATED_AFTER};
use super::route_map::{add_routes_to_list, RECON_LIST_FILE};
use super::tools::start_when_free;
use super::tools::{validator_path, Tools};
use crate::hunt_packs::HUNT_PACKS_DIR;
use serde::Deserialize;
use std::fs;
use std::path::Path;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;
use tokio::time::timeout;

const REJECTED_UPDATES: &str = "ledger-updates.rejected.json";
const REFUSED_UPDATES: &str = "ledger-updates.refused.json";

const VALIDATE_TIMEOUT: Duration = Duration::from_secs(60);

pub(super) const HUNTER_ASSIGNMENTS_FILE: &str = "hunter-assignments.json";
const HUNTER_GROUP_UNITS: usize = 15;
const PLACES_GROUP_UNITS: usize = 10;
const AGENTS_AT_ONCE: usize = 6;

pub(super) async fn check_after(
    tools: &Tools,
    job: &Job,
    work: &Path,
    phase: &str,
    stop: &Stop,
    after_repair: bool,
) -> Result<(), CheckFailure> {
    write_scan_details(job, work);
    let ledger = work.join("out").join("coverage-ledger.json");
    let changed = apply_phase_files(tools, job, work, phase, stop).await?;
    if phase == VALIDATED_AFTER {
        clear_covered_fingerprints(&ledger);
        return validate_full(tools, work, stop).await;
    }
    if changed || (after_repair && ledger.is_file()) {
        let failed = "coverage-ledger.json, built by this app from what the agent wrote, did not pass the audit skill's own check (validate-coverage-ledger.cjs)";
        run_skill_script(tools, work, stop, "validate-coverage-ledger.cjs", std::slice::from_ref(&ledger), "coverage-ledger.json", failed)
            .await?;
    }
    if phase == "recon" && ledger.is_file() {
        write_hunter_assignments(tools, job, work, stop).await?;
        leave_hunt_packs(job, work, stop).await;
    }
    Ok(())
}

pub(super) async fn apply_phase_files(tools: &Tools, job: &Job, work: &Path, phase: &str, stop: &Stop) -> Result<bool, CheckFailure> {
    let ledger = work.join("out").join("coverage-ledger.json");
    let mut changed = false;
    if phase == "recon" {
        if job.new_flow {
            add_routes_to_list(job, work, stop).await?;
        }
        changed = apply_ledger_file(tools, work, stop, RECON_LIST_FILE, "recon-list.applied.json", "build-coverage-ledger.cjs", |list| {
            vec![PathBuf::from("build"), list.to_path_buf(), ledger.clone()]
        })
        .await?;
    } else if phase == "hunt" || phase == VALIDATED_AFTER {
        refuse_bad_updates(work);
        let typed = phase == VALIDATED_AFTER && apply_check_updates_typed(work);
        let applied = format!("ledger-updates-{phase}.applied.json");
        changed = apply_ledger_file(tools, work, stop, "ledger-updates.json", &applied, "build-coverage-ledger.cjs", |updates| {
            vec![PathBuf::from("merge"), ledger.clone(), updates.to_path_buf()]
        })
        .await?
            || typed;
    }
    Ok(changed)
}

pub(super) async fn write_hunter_assignments(tools: &Tools, job: &Job, work: &Path, stop: &Stop) -> Result<(), CheckFailure> {
    let out = work.join("out");
    let mut args = vec![
        PathBuf::from("assign"),
        out.join("coverage-ledger.json"),
        out.join(HUNTER_ASSIGNMENTS_FILE),
        PathBuf::from(if job.diff_base.is_none() { PLACES_GROUP_UNITS } else { HUNTER_GROUP_UNITS }.to_string()),
        PathBuf::from(AGENTS_AT_ONCE.to_string()),
    ];
    if job.diff_base.is_none() {
        args.push(PathBuf::from("place"));
    }
    match skill_script_said(tools, work, stop, "build-coverage-ledger.cjs", &args, HUNTER_ASSIGNMENTS_FILE).await? {
        Ok(()) => Ok(()),
        Err(said) => Err(CheckFailure::Environment(format!(
            "This app could not split the ledger into hunter assignments ({HUNTER_ASSIGNMENTS_FILE}). {}",
            tail(said.trim(), 1500)
        ))),
    }
}

async fn apply_ledger_file(
    tools: &Tools,
    work: &Path,
    stop: &Stop,
    name: &str,
    applied: &str,
    script: &str,
    args: impl FnOnce(&Path) -> Vec<PathBuf>,
) -> Result<bool, CheckFailure> {
    let out = work.join("out");
    let file = out.join(name);
    if !file.is_file() {
        return Ok(false);
    }
    run_skill_script(tools, work, stop, script, &args(&file), name, &format!("{name} did not pass the ledger builder ({script})")).await?;
    fs::rename(&file, out.join(applied))
        .map_err(|e| CheckFailure::Environment(format!("Could not set {name} aside after the ledger was built from it: {e}")))?;
    Ok(true)
}

pub(super) fn clear_covered_in(ledger: &mut [serde_json::Value]) -> usize {
    let mut cleared = 0;
    for unit in ledger {
        if unit["status"] != "covered" {
            continue;
        }
        if let Some(fingerprints) = unit.get_mut("result_fingerprints") {
            if fingerprints.as_array().is_some_and(|list| !list.is_empty()) {
                *fingerprints = serde_json::json!([]);
                cleared += 1;
            }
        }
    }
    cleared
}

fn clear_covered_fingerprints(path: &Path) {
    let Some(mut ledger) = fs::read_to_string(path).ok().and_then(|text| serde_json::from_str::<Vec<serde_json::Value>>(&text).ok()) else {
        return;
    };
    if clear_covered_in(&mut ledger) == 0 {
        return;
    }
    if let Ok(text) = serde_json::to_string_pretty(&ledger) {
        let _ = fs::write(path, format!("{text}\n"));
    }
}

pub(super) struct Rejection {
    pub(super) id: String,
    pub(super) message: Option<String>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum RejectedEntry {
    Id(String),
    Why { coverage_id: String, message: Option<String> },
}

impl From<RejectedEntry> for Rejection {
    fn from(entry: RejectedEntry) -> Rejection {
        match entry {
            RejectedEntry::Id(id) => Rejection { id, message: None },
            RejectedEntry::Why { coverage_id, message } => Rejection { id: coverage_id, message },
        }
    }
}

pub(super) fn take_rejected(work: &Path) -> Vec<Rejection> {
    let mut rejections: Vec<Rejection> = Vec::new();
    for name in [REJECTED_UPDATES, REFUSED_UPDATES] {
        let file = work.join("out").join(name);
        let listed: Vec<RejectedEntry> =
            fs::read_to_string(&file).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
        for rejection in listed.into_iter().map(Rejection::from) {
            if !rejections.iter().any(|known| known.id == rejection.id) {
                rejections.push(rejection);
            }
        }
        let _ = fs::remove_file(file);
    }
    rejections
}

fn refusals_file(refused: Vec<(Option<String>, String)>) -> serde_json::Value {
    let entries = refused.into_iter().filter_map(|(id, message)| Some(serde_json::json!({ "coverage_id": id?, "message": message })));
    serde_json::Value::Array(entries.collect())
}

fn refuse_bad_updates(work: &Path) {
    let file = work.join("out").join("ledger-updates.json");
    let Some((good, refused)) = fs::read_to_string(&file).ok().and_then(|text| crate::ledger::split_updates(&text)) else {
        return;
    };
    if refused.is_empty() {
        return;
    }
    let _ = fs::write(work.join("out").join(REFUSED_UPDATES), refusals_file(refused).to_string());
    let _ = fs::write(&file, serde_json::json!(good).to_string());
}

fn apply_check_updates_typed(work: &Path) -> bool {
    let out = work.join("out");
    let file = out.join("ledger-updates.json");
    let Some(text) = fs::read_to_string(&file).ok() else {
        return false;
    };
    let Some(updates) = serde_json::from_str::<serde_json::Value>(&text).ok().and_then(|parsed| match parsed {
        serde_json::Value::Array(list) => Some(list),
        serde_json::Value::Object(map) => map.get("units").and_then(|units| units.as_array().cloned()),
        _ => None,
    }) else {
        return false;
    };
    let ledger_file = out.join("coverage-ledger.json");
    let Some(mut ledger) =
        fs::read_to_string(&ledger_file).ok().and_then(|text| serde_json::from_str::<Vec<serde_json::Value>>(&text).ok())
    else {
        return false;
    };
    let done = crate::ledger::apply_check_updates(&mut ledger, updates);
    if !done.refused.is_empty() {
        let mut entries: Vec<serde_json::Value> =
            fs::read_to_string(out.join(REFUSED_UPDATES)).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
        entries.extend(refusals_file(done.refused).as_array().cloned().unwrap_or_default());
        let _ = fs::write(out.join(REFUSED_UPDATES), serde_json::Value::Array(entries).to_string());
    }
    if done.applied > 0 {
        if let Ok(text) = serde_json::to_string_pretty(&ledger) {
            let _ = fs::write(&ledger_file, format!("{text}\n"));
        }
    }
    let _ = fs::write(out.join("ledger-updates-check.typed.json"), &text);
    if done.left.is_empty() {
        let _ = fs::remove_file(&file);
    } else {
        let _ = fs::write(&file, serde_json::json!(done.left).to_string());
    }
    done.applied > 0
}

pub(super) fn ledger_values(work: &Path) -> Vec<serde_json::Value> {
    fs::read_to_string(work.join("out").join("coverage-ledger.json"))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

// -----
// A full audit ends by checking findings.json and coverage-ledger.json with the skill's own
// validators. The agent may not run node on this computer, so this app does, after the agent
// has ended: the skill's two scripts, each on one file the agent left, nothing else. A file the
// agent did not write fails the same way as one that does not pass. The failure goes to the
// dashboard with the validator's own words, and the folder stays for a person to read.
// The scripts run from the app's own bundle, not from ~/.claude/skills: the agent has run
// by now and could have changed a copy there.
// -----
pub(super) async fn validate_full(tools: &Tools, work: &Path, stop: &Stop) -> Result<(), CheckFailure> {
    fix_findings(work);
    for (script, file) in [("validate-findings.cjs", "findings.json"), ("validate-coverage-ledger.cjs", "coverage-ledger.json")] {
        let path = work.join("out").join(file);
        if !path.is_file() {
            return Err(CheckFailure::Environment(format!("The audit finished without writing {file}, which a full audit must have.")));
        }
        let args = full_check_arguments(work, path);
        run_skill_script(tools, work, stop, script, &args, file, &format!("{file} did not pass the audit skill's own check ({script})"))
            .await?;
    }
    Ok(())
}

fn full_check_arguments(work: &Path, file: PathBuf) -> Vec<PathBuf> {
    let repo = work.join("repo");
    if !repo.is_dir() {
        return vec![file];
    }
    vec![file, PathBuf::from("--repo"), repo]
}

pub(super) fn node_arguments(skill: &Path, script: &str, args: &[PathBuf], windows: bool) -> Vec<std::ffi::OsString> {
    let mut all = Vec::new();
    if windows {
        all.push("--require".into());
        all.push(skill.join("windows-input-shim.cjs").into_os_string());
    }
    all.push(skill.join(script).into_os_string());
    all.extend(args.iter().map(|arg| arg.clone().into_os_string()));
    all
}

pub(super) async fn run_skill_script(
    tools: &Tools,
    work: &Path,
    stop: &Stop,
    script: &str,
    args: &[PathBuf],
    file: &str,
    failed: &str,
) -> Result<(), CheckFailure> {
    match skill_script_said(tools, work, stop, script, args, file).await? {
        Ok(()) => Ok(()),
        Err(said) => Err(CheckFailure::Content(format!("{failed}. {}", tail(said.trim(), 1500)))),
    }
}

pub(super) async fn add_more_blocks_to_packs(tools: &Tools, work: &Path, stop: &Stop) {
    let folder = work.join("out").join(HUNT_PACKS_DIR);
    let mut packs: Vec<PathBuf> = fs::read_dir(&folder)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "md") && !path.to_string_lossy().ends_with(".more.md"))
        .collect();
    packs.sort();
    for pack in packs {
        let more = pack.with_extension("more.md");
        let shown = pack.with_extension("shown.txt");
        let _ = fs::remove_file(&more);
        let Some(text) = fs::read_to_string(&pack).ok().map(|text| capped(&text)) else { continue };
        if fs::write(&shown, text).is_err() {
            continue;
        }
        let _ = skill_script_said(tools, work, stop, "pick-more-blocks.cjs", &[shown.clone(), more], "the hunt pack").await;
        let _ = fs::remove_file(shown);
    }
}

pub(super) async fn skill_script_said(
    tools: &Tools,
    work: &Path,
    stop: &Stop,
    script: &str,
    args: &[PathBuf],
    file: &str,
) -> Result<Result<(), String>, CheckFailure> {
    use CheckFailure::Environment;
    let node = tools.node.as_ref().ok_or_else(|| Environment("Node.js is not installed on this computer, or elise cannot find it. A full audit is checked with Node.js: install it from https://nodejs.org, then start the scan again.".to_string()))?;
    let skill = tools.skills.join("security-audit");
    if !skill.join(script).is_file() {
        return Err(Environment(format!("The audit skill's check ({script}) was not found in {}. Reinstall elise.", skill.display())));
    }
    let mut command = Command::new(node);
    command
        .args(node_arguments(&skill, script, args, cfg!(windows)))
        .current_dir(work)
        .env_clear()
        .env("PATH", validator_path(node))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    for name in ["SystemRoot", "windir", "TEMP", "TMP"] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    let child = start_when_free(|| command.spawn()).await.map_err(|e| Environment(format!("Could not run the check on {file}: {e}")))?;
    let ran = tokio::select! {
        ran = timeout(VALIDATE_TIMEOUT, child.wait_with_output()) => ran,
        _ = stop.stopped() => return Err(Environment(STOPPED.to_string())),
    };
    let output = match ran {
        Ok(result) => result.map_err(|e| Environment(format!("Could not run the check on {file}: {e}")))?,
        Err(_) => return Err(Environment(format!("The check on {file} did not finish in a minute, so this runner stopped it."))),
    };
    if !output.status.success() {
        let said = format!("{} {}", String::from_utf8_lossy(&output.stdout).trim(), String::from_utf8_lossy(&output.stderr).trim());
        return Ok(Err(said));
    }
    Ok(Ok(()))
}

// Why `validate_full` failed. Only `Content`, a validator that ran and reported errors about the
// agent's files, is something the agent can fix, so only it may start the repair run. `Environment`
// (no Node.js, a file the audit never wrote, the skill's script missing, a check that could not run or
// did not finish) ends the Scan at once with its message, and nothing more is spent.
pub(super) enum CheckFailure {
    Environment(String),
    Content(String),
}

impl CheckFailure {
    pub(super) fn message(self) -> String {
        match self {
            CheckFailure::Environment(message) | CheckFailure::Content(message) => message,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rejected_unit_keeps_the_reason_the_ledger_builder_gave() {
        let work = std::env::temp_dir().join(format!("elise-rejected-{}", std::process::id()));
        fs::create_dir_all(work.join("out")).unwrap();
        let rejected = serde_json::json!([{ "coverage_id": "u1", "message": "block X is not a heading" }, "u2"]);
        fs::write(work.join("out").join(REJECTED_UPDATES), rejected.to_string()).unwrap();
        let refused = refusals_file(vec![(Some("u3".to_string()), "bad checks".to_string())]);
        fs::write(work.join("out").join(REFUSED_UPDATES), refused.to_string()).unwrap();

        let taken: Vec<(String, Option<String>)> = take_rejected(&work).into_iter().map(|r| (r.id, r.message)).collect();
        let _ = fs::remove_dir_all(&work);

        let said = |id: &str, message: Option<&str>| (id.to_string(), message.map(str::to_string));
        assert_eq!(taken, [said("u1", Some("block X is not a heading")), said("u2", None), said("u3", Some("bad checks"))]);
    }
}
