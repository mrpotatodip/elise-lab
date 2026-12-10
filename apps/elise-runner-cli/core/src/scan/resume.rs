use super::agent::{read_record, Agent, RECORD_END};
use super::agent_runs::AGENT_RUNS_FILE;
use super::audit::{audit_prepared, prepare};
use super::checks::{run_skill_script, validate_full, CheckFailure};
use super::claude_code::logged_cost;
use super::control::{OnEvent, Stop};
use super::files::{copy_out, read_trimmed, Report};
use super::job::{runs_new_flow, Job, Source};
use super::phases::{phase_minute, Halt, PHASES, VALIDATED_AFTER};
use super::runs::HELD_EXTENSION;
use super::saved::{folder_name, is_real_folder, move_folder, only_for_the_person, safe_id, FolderLock, Moved, Places};
use super::spend::money;
use super::tools::Tools;
use serde::Deserialize;
use serde::Serialize;
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;
use std::path::PathBuf;

const CHECKPOINT_FILE: &str = "checkpoint.json";
const CHECKPOINT_COPIES: [&str; 2] = ["checkpoint-out", "checkpoint-out-b"];
const ANOTHER_FLOW: &str = "it was made by an earlier Scan flow that this Runner no longer runs.";
const EARLIER: &str = "earlier-";
const NO_CHECKPOINT: &str =
    "the work folder has no checkpoint this Runner can read (it was removed, or the Scan ended before its first one).";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Checkpoint {
    scan_id: String,
    phases_done: Vec<String>,
    spent_usd: f64,
    commit: String,
    repo_status: String,
    #[serde(default)]
    new_flow: bool,
    #[serde(default = "first_copy")]
    files: String,
    #[serde(default)]
    taken_from: Option<String>,
}

fn first_copy() -> String {
    CHECKPOINT_COPIES[0].to_string()
}

pub(super) struct Resume {
    pub(super) earlier: String,
    pub(super) done: Vec<String>,
    pub(super) before_usd: f64,
    new_flow: bool,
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
    let previous = read_checkpoint(work).map(|checkpoint| checkpoint.files);
    let [first, second] = CHECKPOINT_COPIES;
    let files = if previous.as_deref() == Some(first) { second } else { first };
    let copy = work.join(files);
    let _ = fs::remove_dir_all(&copy);
    if copy_out(&work.join("out"), &copy).is_err() {
        return;
    }
    let checkpoint = Checkpoint {
        scan_id: job.scan_id.clone(),
        phases_done: done.to_vec(),
        spent_usd: money(spent_usd),
        commit,
        repo_status,
        new_flow: job.new_flow,
        files: files.to_string(),
        taken_from: None,
    };
    if save_checkpoint(work, &checkpoint).is_ok() {
        if let Some(previous) = previous.filter(|previous| previous != files && CHECKPOINT_COPIES.contains(&previous.as_str())) {
            let _ = fs::remove_dir_all(work.join(previous));
        }
    }
}

fn save_checkpoint(work: &Path, checkpoint: &Checkpoint) -> Result<(), String> {
    let failed = |e: String| format!("Could not write the folder's checkpoint: {e}");
    let text = serde_json::to_string(checkpoint).map_err(|e| failed(e.to_string()))?;
    let partial = work.join(format!("{CHECKPOINT_FILE}.tmp"));
    fs::write(&partial, text).and_then(|()| fs::rename(partial, work.join(CHECKPOINT_FILE))).map_err(|e| failed(e.to_string()))
}

fn read_checkpoint(work: &Path) -> Option<Checkpoint> {
    serde_json::from_str(&fs::read_to_string(work.join(CHECKPOINT_FILE)).ok()?).ok()
}

fn kept_folder_of<'a>(job: &'a Job, work: &Path, old: &Path) -> Option<(&'a str, PathBuf)> {
    let first = job.resumes_scan_id.as_deref();
    let chain = first.into_iter().chain(job.earlier_scan_ids.iter().map(String::as_str)).filter(|id| safe_id(id));
    let mut places = chain.flat_map(|id| {
        let name = folder_name(id);
        [(id, work.with_file_name(&name)), (id, old.join(name))]
    });
    places.find(|(_, folder)| is_real_folder(folder))
}

fn resume_plan(job: &Job, work: &Path, old: &Path) -> Result<(Resume, PathBuf, FolderLock), String> {
    if job.resumes_scan_id.as_deref().filter(|id| safe_id(id)).is_none() {
        return Err(refused("the job does not name the earlier Scan."));
    }
    if job.source != Source::Git {
        return Err(refused("only a Scan of a git repository can be resumed."));
    }
    if job.skill != "full" || job.phase_prompts.is_empty() {
        return Err(refused("the job carries no Phase prompts to continue with."));
    }
    let Some((earlier, kept)) = kept_folder_of(job, work, old) else {
        return Err(refused(NO_CHECKPOINT));
    };
    let lock = FolderLock::hold(&kept).ok_or_else(|| refused("its work folder is in use by another process."))?;
    let resume = check_folder(earlier, &kept)?;
    if resume.new_flow != job.new_flow {
        return Err(refused(ANOTHER_FLOW));
    }
    Ok((resume, kept, lock))
}

pub fn check_kept(scan_id: &str) -> Result<Vec<String>, String> {
    if !safe_id(scan_id) {
        return Err(refused("that is not a Scan id."));
    }
    let Some(folder) = Places::of_this_computer().find(scan_id) else {
        return Err(refused(NO_CHECKPOINT));
    };
    resumable_phases(scan_id, &folder)
}

pub(super) fn resumable_phases(scan_id: &str, folder: &Path) -> Result<Vec<String>, String> {
    let resume = check_folder(scan_id, folder)?;
    if resume.new_flow != runs_new_flow() {
        return Err(refused(ANOTHER_FLOW));
    }
    Ok(resume.done)
}

pub(super) fn check_folder(earlier: &str, work: &Path) -> Result<Resume, String> {
    let Some(checkpoint) = read_checkpoint(work) else {
        return Err(refused(NO_CHECKPOINT));
    };
    if checkpoint.scan_id != earlier && checkpoint.taken_from.as_deref() != Some(earlier) {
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
    if !CHECKPOINT_COPIES.contains(&checkpoint.files.as_str()) || !is_real_folder(&work.join(&checkpoint.files)) {
        return Err(refused("the files of the work folder's last checkpoint are gone."));
    }
    let done = checkpoint.phases_done.into_iter().filter(|phase| phase != "report").collect();
    Ok(Resume { earlier: earlier.to_string(), done, before_usd: logged_spend(work), new_flow: checkpoint.new_flow })
}

fn logged_spend(work: &Path) -> f64 {
    let Ok(entries) = fs::read_dir(work) else {
        return 0.0;
    };
    let held_end = format!(".{HELD_EXTENSION}");
    let runs: BTreeSet<String> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let run = [".log", held_end.as_str(), RECORD_END].iter().find_map(|end| name.strip_suffix(end))?;
            run.contains("agent-").then(|| run.to_string())
        })
        .collect();
    money(runs.iter().filter_map(|run| run_spend(work, run)).sum())
}

fn run_spend(work: &Path, run: &str) -> Option<f64> {
    let reported = match read_record(&work.join(format!("{run}{RECORD_END}"))) {
        Some(record) => record.usage.and_then(|usage| usage.cost_usd),
        None => fs::read_to_string(work.join(format!("{run}.log"))).ok().and_then(|log| logged_cost(&log)),
    };
    reported.or_else(|| {
        fs::read_to_string(work.join(format!("{run}.{HELD_EXTENSION}")))
            .ok()?
            .parse()
            .ok()
            .filter(|usd: &f64| usd.is_finite() && *usd > 0.0)
    })
}

fn set_earlier_logs_aside(work: &Path, earlier: &str) -> Result<(), String> {
    let entries = fs::read_dir(work).map_err(|e| format!("Could not read the work folder: {e}"))?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let is_log = name.starts_with("agent") && [".log", ".err", ".held", RECORD_END].iter().any(|end| name.ends_with(end));
        if is_log || name == AGENT_RUNS_FILE {
            fs::rename(entry.path(), work.join(format!("{EARLIER}{earlier}-{name}")))
                .map_err(|e| format!("Could not set the earlier Scan's log {name} aside: {e}"))?;
        }
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn execute_resume(
    tools: &Tools,
    agent: &dyn Agent,
    job: &Job,
    work: &Path,
    old: &Path,
    on_event: OnEvent<'_>,
    stop: &Stop,
) -> Result<Report, String> {
    let (resume, kept, lock) = resume_plan(job, work, old)?;
    prepare(agent, job, &kept)?;
    take_over(job, &kept, work, &resume.earlier)?;
    drop(lock);
    audit_prepared(tools, agent, job, work, Some(resume), phase_minute(), on_event, stop).await
}

fn take_over(job: &Job, kept: &Path, work: &Path, earlier: &str) -> Result<(), String> {
    let _ = fs::remove_dir_all(work);
    let failed = |e: std::io::Error| format!("Could not take over the earlier Scan's work folder: {e}");
    rename_checkpoint(kept, &job.scan_id, Some(earlier))?;
    let moved = match move_folder(kept, work) {
        Ok(moved) => moved,
        Err(error) => {
            let _ = rename_checkpoint(kept, earlier, None);
            return Err(failed(error));
        }
    };
    let taken = only_for_the_person(work).map_err(failed).and_then(|()| set_earlier_logs_aside(work, earlier));
    if let Err(error) = taken {
        if moved == Moved::Copied {
            let _ = fs::remove_dir_all(work);
            let _ = rename_checkpoint(kept, earlier, None);
        } else {
            let _ = rename_checkpoint(work, earlier, None);
            let _ = fs::rename(work, kept);
        }
        return Err(error);
    }
    if moved == Moved::Copied {
        let _ = fs::remove_dir_all(kept);
    }
    Ok(())
}

fn rename_checkpoint(work: &Path, scan_id: &str, taken_from: Option<&str>) -> Result<(), String> {
    let mut checkpoint = read_checkpoint(work).ok_or_else(|| "Could not read the folder's checkpoint.".to_string())?;
    checkpoint.scan_id = scan_id.to_string();
    checkpoint.taken_from = taken_from.map(str::to_string);
    save_checkpoint(work, &checkpoint)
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
    let copy = work.join(read_checkpoint(work).map_or_else(first_copy, |checkpoint| checkpoint.files));
    if copy.is_dir() {
        copy_out(&copy, &out).map_err(|e| format!("Could not put the files of the last checkpoint back: {e}"))
    } else {
        fs::create_dir_all(&out).map_err(|e| format!("Could not clear the Phase's files: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::super::agent::{write_record, AgentOutcome, End, Usage};
    use super::logged_spend;
    use std::fs;
    use std::path::{Path, PathBuf};

    fn folder(name: &str) -> PathBuf {
        let work = std::env::temp_dir().join(format!("eliselab-resume-test-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&work);
        fs::create_dir_all(&work).unwrap();
        work
    }

    fn ran(work: &Path, name: &str, phase: &str, end: End, cost_usd: Option<f64>) {
        let log = work.join(format!("{name}.log"));
        fs::write(&log, "plain words from an Agent that writes no stream-json\n").unwrap();
        let usage = Usage { cost_usd, input_tokens: 10, output_tokens: 5, ..Usage::default() };
        write_record(&AgentOutcome { end, answer: None, usage: Some(usage), may_have_spent: true, log }, phase);
    }

    fn claude_log(cost: f64) -> String {
        format!(
            "{{\"type\":\"assistant\",\"message\":{{\"model\":\"claude-sonnet-4-5\"}}}}\n{{\"type\":\"result\",\"subtype\":\"success\",\"total_cost_usd\":{cost}}}\n"
        )
    }

    #[test]
    fn resume_counts_the_spend_in_each_runs_outcome_record() {
        let work = folder("records");
        ran(&work, "agent-recon", "recon", End::Done, Some(1.25));
        ran(&work, "agent-hunt", "hunt", End::BudgetSpent, Some(3.5));
        ran(&work, "agent-check-fp-1-1", "check", End::TimedOut { minutes: 20 }, None);
        fs::write(work.join("agent-check-fp-1-1.held"), "0.75").unwrap();

        assert_eq!(logged_spend(&work), 5.5);
        let _ = fs::remove_dir_all(&work);
    }

    #[test]
    fn resume_reads_a_work_folder_from_an_older_runner_through_claudes_logs() {
        let work = folder("older");
        fs::write(work.join("agent-recon.log"), claude_log(1.25)).unwrap();
        fs::write(work.join("earlier-scan_a-agent-hunt.log"), claude_log(3.5)).unwrap();
        fs::write(work.join("agent-check-fp-1-1.log"), claude_log(0.4)).unwrap();
        fs::write(work.join("agent-check-fp-1-1.held"), "2").unwrap();
        fs::write(work.join("agent-check-fp-2-1.log"), "{\"type\":\"assistant\"").unwrap();
        fs::write(work.join("agent-check-fp-2-1.held"), "0.75").unwrap();
        fs::write(work.join("agent.log"), claude_log(9.0)).unwrap();
        fs::write(work.join("agent-runs.jsonl"), "{\"phase\":\"recon\",\"run\":{\"costUsd\":1.25}}\n").unwrap();

        assert_eq!(logged_spend(&work), 5.9);
        let _ = fs::remove_dir_all(&work);
    }
}
