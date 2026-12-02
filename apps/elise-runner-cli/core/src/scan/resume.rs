use super::agent::last_result;
use super::agent_runs::AGENT_RUNS_FILE;
use super::audit::{audit_prepared, prepare};
use super::checks::{run_skill_script, validate_full, CheckFailure};
use super::control::{OnEvent, Stop};
use super::files::{copy_out, read_trimmed, Report};
use super::job::{Job, Source};
use super::phases::{phase_minute, Halt, PHASES, VALIDATED_AFTER};
use super::spend::{cost_of, money};
use super::tools::Tools;
use serde::Deserialize;
use serde::Serialize;
use std::fs;
use std::path::Path;
use std::path::PathBuf;

const CHECKPOINT_FILE: &str = "checkpoint.json";
const CHECKPOINT_OUT: &str = "checkpoint-out";
const EARLIER: &str = "earlier-";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Checkpoint {
    scan_id: String,
    phases_done: Vec<String>,
    spent_usd: f64,
    commit: String,
    repo_status: String,
}

pub(super) struct Resume {
    pub(super) earlier: String,
    pub(super) done: Vec<String>,
    pub(super) before_usd: f64,
}

pub fn refused(why: &str) -> String {
    format!("This Scan cannot resume the earlier one: {why} Start a new Scan instead.")
}

fn git_text(repo: &Path, args: &[&str]) -> Option<String> {
    let mut command = std::process::Command::new("git");
    command.arg("-C").arg(repo).args(args).env("GIT_OPTIONAL_LOCKS", "0");
    for outer in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"] {
        command.env_remove(outer);
    }
    let output = command.output().ok()?;
    output.status.success().then(|| String::from_utf8_lossy(&output.stdout).to_string())
}

fn repo_status(work: &Path) -> Option<String> {
    git_text(&work.join("repo"), &["status", "--porcelain", "--untracked-files=no"])
}

pub(super) fn write_checkpoint(work: &Path, job: &Job, done: &[String], spent_usd: f64) {
    let Some(commit) = read_trimmed(work.join("repo.sha")) else {
        return;
    };
    let Some(repo_status) = repo_status(work) else {
        return;
    };
    let copy = work.join(CHECKPOINT_OUT);
    let _ = fs::remove_dir_all(&copy);
    if copy_out(&work.join("out"), &copy).is_err() {
        return;
    }
    let checkpoint =
        Checkpoint { scan_id: job.scan_id.clone(), phases_done: done.to_vec(), spent_usd: money(spent_usd), commit, repo_status };
    let Ok(text) = serde_json::to_string(&checkpoint) else {
        return;
    };
    let partial = work.join(format!("{CHECKPOINT_FILE}.tmp"));
    if fs::write(&partial, text).is_ok() {
        let _ = fs::rename(partial, work.join(CHECKPOINT_FILE));
    }
}

fn read_checkpoint(work: &Path) -> Option<Checkpoint> {
    serde_json::from_str(&fs::read_to_string(work.join(CHECKPOINT_FILE)).ok()?).ok()
}

fn safe_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn resume_plan(job: &Job, work: &Path) -> Result<(Resume, PathBuf), String> {
    let Some(first) = job.resumes_scan_id.as_deref().filter(|id| safe_id(id)) else {
        return Err(refused("the job does not name the earlier Scan."));
    };
    if job.source != Source::Git {
        return Err(refused("only a Scan of a git repository can be resumed."));
    }
    if job.skill != "full" || job.phase_prompts.is_empty() {
        return Err(refused("the job carries no Phase prompts to continue with."));
    }
    let chain = std::iter::once(first).chain(job.earlier_scan_ids.iter().map(String::as_str)).filter(|id| safe_id(id));
    let folders = chain.map(|id| (id, work.with_file_name(format!("eliselab-runner-{id}"))));
    let (earlier, kept) = folders
        .into_iter()
        .find(|(_, folder)| folder.is_dir())
        .unwrap_or_else(|| (first, work.with_file_name(format!("eliselab-runner-{first}"))));
    check_folder(earlier, &kept).map(|resume| (resume, kept))
}

pub fn check_kept(scan_id: &str) -> Result<Vec<String>, String> {
    if !safe_id(scan_id) {
        return Err(refused("that is not a Scan id."));
    }
    check_folder(scan_id, &std::env::temp_dir().join(format!("eliselab-runner-{scan_id}"))).map(|resume| resume.done)
}

fn lock_path(work: &Path) -> PathBuf {
    let name = work.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_default();
    work.with_file_name(format!("{name}.lock"))
}

pub(super) struct FolderLock {
    _file: fs::File,
    path: PathBuf,
}

impl FolderLock {
    pub(super) fn hold(work: &Path) -> Option<FolderLock> {
        let path = lock_path(work);
        let file = fs::OpenOptions::new().create(true).truncate(false).write(true).open(&path).ok()?;
        file.try_lock().ok()?;
        Some(FolderLock { _file: file, path })
    }
}

impl Drop for FolderLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn in_use(work: &Path) -> bool {
    let Ok(file) = fs::OpenOptions::new().write(true).open(lock_path(work)) else {
        return false;
    };
    matches!(file.try_lock(), Err(fs::TryLockError::WouldBlock))
}

pub struct KeptFolder {
    pub scan_id: String,
    pub path: PathBuf,
    pub done: Option<Vec<String>>,
}

pub fn kept_folders() -> Vec<KeptFolder> {
    let Ok(entries) = fs::read_dir(std::env::temp_dir()) else {
        return Vec::new();
    };
    let mut folders: Vec<KeptFolder> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let scan_id = name.strip_prefix("eliselab-runner-").filter(|id| safe_id(id))?.to_string();
            let path = entry.path();
            (path.is_dir() && !in_use(&path)).then(|| KeptFolder { done: check_kept(&scan_id).ok(), scan_id, path })
        })
        .collect();
    folders.sort_by(|a, b| a.scan_id.cmp(&b.scan_id));
    folders
}

fn check_folder(earlier: &str, work: &Path) -> Result<Resume, String> {
    let Some(checkpoint) = read_checkpoint(work) else {
        return Err(refused(
            "the work folder has no checkpoint this Runner can read (it was removed, or the Scan ended before its first one).",
        ));
    };
    if checkpoint.scan_id != earlier {
        return Err(refused(&format!("the work folder's checkpoint belongs to Scan {}, not Scan {earlier}.", checkpoint.scan_id)));
    }
    let in_order =
        checkpoint.phases_done.len() <= PHASES.len() && checkpoint.phases_done.iter().zip(PHASES).all(|(done, (phase, _))| done == phase);
    if !in_order {
        return Err(refused("the work folder's checkpoint lists Phases this Runner does not know."));
    }
    let recorded = read_trimmed(work.join("repo.sha"));
    let head = git_text(&work.join("repo"), &["rev-parse", "HEAD"]).map(|text| text.trim().to_string());
    if recorded.as_deref() != Some(checkpoint.commit.as_str()) || head.as_deref() != Some(checkpoint.commit.as_str()) {
        return Err(refused("the repository in the work folder is not at the commit the earlier Scan used."));
    }
    if repo_status(work).as_deref() != Some(checkpoint.repo_status.as_str()) {
        return Err(refused("the repository in the work folder has been edited since the earlier Scan's last Phase."));
    }
    let done = checkpoint.phases_done.into_iter().filter(|phase| phase != "report").collect();
    Ok(Resume { earlier: earlier.to_string(), done, before_usd: logged_spend(work) })
}

fn logged_spend(work: &Path) -> f64 {
    let Ok(entries) = fs::read_dir(work) else {
        return 0.0;
    };
    let cost: f64 = entries
        .flatten()
        .filter(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            name.ends_with(".log") && name.contains("agent-")
        })
        .filter_map(|entry| last_result(&fs::read_to_string(entry.path()).ok()?))
        .filter_map(|result| cost_of(&result))
        .sum();
    money(cost)
}

fn set_earlier_logs_aside(work: &Path, earlier: &str) -> Result<(), String> {
    let entries = fs::read_dir(work).map_err(|e| format!("Could not read the work folder: {e}"))?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let is_log = name.starts_with("agent") && (name.ends_with(".log") || name.ends_with(".err"));
        if is_log || name == AGENT_RUNS_FILE {
            fs::rename(entry.path(), work.join(format!("{EARLIER}{earlier}-{name}")))
                .map_err(|e| format!("Could not set the earlier Scan's log {name} aside: {e}"))?;
        }
    }
    Ok(())
}

pub(super) async fn execute_resume(tools: &Tools, job: &Job, work: &Path, on_event: OnEvent<'_>, stop: &Stop) -> Result<Report, String> {
    let (resume, kept) = resume_plan(job, work)?;
    prepare(tools, job, &kept)?;
    take_over(job, &kept, work, &resume.earlier)?;
    audit_prepared(tools, job, work, Some(resume), phase_minute(), on_event, stop).await
}

fn take_over(job: &Job, kept: &Path, work: &Path, earlier: &str) -> Result<(), String> {
    let _ = fs::remove_dir_all(work);
    fs::rename(kept, work).map_err(|e| format!("Could not take over the earlier Scan's work folder: {e}"))?;
    let taken = rename_checkpoint(work, &job.scan_id).and_then(|()| set_earlier_logs_aside(work, earlier));
    if let Err(error) = taken {
        let _ = rename_checkpoint(work, earlier);
        let _ = fs::rename(work, kept);
        return Err(error);
    }
    Ok(())
}

fn rename_checkpoint(work: &Path, scan_id: &str) -> Result<(), String> {
    let mut checkpoint = read_checkpoint(work).ok_or_else(|| "Could not read the folder's checkpoint.".to_string())?;
    checkpoint.scan_id = scan_id.to_string();
    let text = serde_json::to_string(&checkpoint).map_err(|e| format!("Could not write the folder's checkpoint: {e}"))?;
    fs::write(work.join(CHECKPOINT_FILE), text).map_err(|e| format!("Could not write the folder's checkpoint: {e}"))
}

const RESUME_NOTE: &str = "This run carries on from an earlier attempt at this audit that ended before it finished, and its files are in ./out. Keep every unit of ./out/coverage-ledger.json whose status is final exactly as it is. Put each unit whose status is in_progress back to planned. Work only the units that are not final, and continue at the wave the ledger and run-metadata.json record. Do not redo finished work.";

pub(super) async fn restart_prompt(tools: &Tools, work: &Path, phase: &str, prompt: String, stop: &Stop) -> Result<String, Halt> {
    if phase == "hunt" || phase == VALIDATED_AFTER {
        let ledger = work.join("out").join("coverage-ledger.json");
        let valid = ledger.is_file()
            && match run_skill_script(tools, work, stop, "validate-coverage-ledger.cjs", &[ledger], "coverage-ledger.json", "").await {
                Ok(()) => true,
                Err(CheckFailure::Content(_)) => false,
                Err(CheckFailure::Environment(error)) => return Err(error.into()),
            };
        if valid {
            let said = if phase == VALIDATED_AFTER {
                match validate_full(tools, work, stop).await {
                    Err(CheckFailure::Content(words)) => Some(words),
                    _ => None,
                }
            } else {
                None
            };
            return Ok(match said {
                Some(words) => format!(
                    "{prompt}\n\n{RESUME_NOTE} The check of the files said: {}",
                    words.split_whitespace().collect::<Vec<_>>().join(" ")
                ),
                None => format!("{prompt}\n\n{RESUME_NOTE}"),
            });
        }
    }
    restore_checkpoint(work)?;
    if phase == "report" {
        let _ = fs::remove_file(work.join("out").join("REPORT.md"));
    }
    Ok(prompt)
}

pub(super) fn restore_checkpoint(work: &Path) -> Result<(), String> {
    let out = work.join("out");
    let _ = fs::remove_dir_all(&out);
    let copy = work.join(CHECKPOINT_OUT);
    if copy.is_dir() {
        copy_out(&copy, &out).map_err(|e| format!("Could not put the files of the last checkpoint back: {e}"))
    } else {
        fs::create_dir_all(&out).map_err(|e| format!("Could not clear the Phase's files: {e}"))
    }
}
