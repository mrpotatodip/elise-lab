use super::agent::{Access, Agent, End, NotReady, Readiness, Trace, AGENT_TIMEOUT};
use super::changed_lines::{self, CHANGED_LINES_FILE};
use super::checks::{validate_full, CheckFailure};
use super::clone::{clone_repo, safe_ref};
use super::control::{OnEvent, Stop, STOPPED};
use super::details::write_scan_details;
use super::files::{collect, Report};
use super::fixes::fix_findings;
use super::job::{safe_handover_name, Job, Source};
use super::phases::{edit_run, phase_minute, run_phases, ScanPlace};
use super::resume::{execute_resume, Resume};
use super::saved::{only_for_the_person, Places};
use super::spend::{budget_for, cap_reached_message, timed_out_message};
use super::tools::Tools;
use super::untrusted::strip_untrusted;
use super::verify::verify_fixes;
use crate::git_access;
use crate::git_token;
use crate::providers::clone_address;
use crate::providers::read_archive;
use crate::providers::Settings;
use std::fs;
use std::path::Path;
use std::time::Duration;

// -----
// One scan from clone (or the upload's zip) to report. Every Err is a sentence that goes to the
// dashboard as the scan's error, so it says what to do. An archive job runs no git at all; its
// unpacked `repo` gets the same clean-up as a clone (`strip_untrusted`, in `audit`).
// -----
#[allow(clippy::too_many_arguments)]
pub(super) async fn execute(
    token: &str,
    tools: &Tools,
    agent: &dyn Agent,
    job: &Job,
    settings: &Settings,
    places: &Places,
    on_event: OnEvent<'_>,
    stop: &Stop,
) -> Result<Report, String> {
    if !job.scan_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("The scan id is not one this runner will use.".into());
    }
    agent.ready(Readiness { answers_in_a_schema: job.new_flow, check_sign_in: false }, stop).await.map_err(NotReady::message)?;
    let work = &places.new_folder(&job.scan_id);
    let place = ScanPlace { tools, agent, job, work, stop };
    if job.resume {
        skill_dir_of(job)?;
        return execute_resume(place, &places.old, on_event).await;
    }
    if let Some(base) = &job.diff_base {
        let head_named = job.git_ref.as_deref().is_some_and(|name| !name.is_empty());
        if !matches!(job.source, Source::Git) || !head_named || !safe_ref(base) {
            return Err(
                "This runner cannot read that pull request: it needs the branch the pull request comes from and the branch it goes into."
                    .into(),
            );
        }
    }
    let clone = match job.source {
        Source::Git => {
            let address = clone_address(&job.repo, settings)?;
            let git_ref = job.git_ref.clone().unwrap_or_default();
            if !git_ref.is_empty() && !safe_ref(&git_ref) {
                return Err("That branch, tag or commit name is not one this runner will fetch.".into());
            }
            let helper = git_token::Helper::for_host(&address.host);
            tokio::select! {
                access = git_access::check(&address, helper.as_ref()) => access?,
                _ = stop.stopped() => return Err(STOPPED.to_string()),
            }
            Some((address.clone_url, git_ref, helper))
        }
        Source::Archive {} => None,
    };
    skill_dir_of(job)?;

    let _ = fs::remove_dir_all(work);
    fs::create_dir_all(work.join("out"))
        .and_then(|()| only_for_the_person(work))
        .map_err(|e| format!("Could not make a work folder: {e}"))?;
    if !job.priors_json.is_empty() {
        fs::write(work.join("prior-findings.json"), &job.priors_json).map_err(|e| format!("Could not save the earlier findings: {e}"))?;
    }
    for file in job.handover_files.iter().filter(|file| safe_handover_name(&file.name)) {
        fs::write(work.join("out").join(&file.name), &file.content).map_err(|e| format!("Could not save {}: {e}", file.name))?;
    }

    match clone {
        Some((clone_url, git_ref, helper)) => {
            clone_repo(work, &clone_url, &git_ref, job.diff_base.as_deref(), helper.as_ref(), stop).await?
        }
        None => tokio::select! {
            read = read_archive(token, &job.scan_id, work) => read?,
            _ = stop.stopped() => return Err(STOPPED.to_string()),
        },
    }
    let changed = match job.diff_base {
        Some(_) => Some(changed_lines::read(&work.join("repo"), changed_lines::BASE_REF).await?),
        None => None,
    };
    if let Some(lines) = &changed {
        fs::write(work.join("out").join(CHANGED_LINES_FILE), lines).map_err(|e| format!("Could not save the changed lines: {e}"))?;
    }
    let mut report = audit(place, phase_minute(), on_event).await?;
    if let Some(lines) = changed {
        report.files.insert(CHANGED_LINES_FILE.to_string(), lines);
    }
    Ok(report)
}

fn skill_dir_of(job: &Job) -> Result<&'static str, String> {
    match job.skill.as_str() {
        "lite" => Ok("security-audit-lite"),
        "full" => Ok("security-audit"),
        other => Err(format!("This runner does not know the \"{other}\" audit.")),
    }
}

// -----
// Everything after the clone: the agent's settings and skill, the run or the four Phases, the
// validators and the files to send. The work folder holds `repo`, `out` and what the clone left.
// -----
pub(super) async fn audit(place: ScanPlace<'_>, minute: Duration, on_event: OnEvent<'_>) -> Result<Report, String> {
    prepare(place.agent, place.job, place.work)?;
    audit_prepared(place, None, minute, on_event).await
}

pub(super) fn prepare(agent: &dyn Agent, job: &Job, work: &Path) -> Result<(), String> {
    strip_untrusted(&work.join("repo"), agent.instruction_files()).map_err(|e| format!("Could not clean the cloned repository: {e}"))?;
    check_scope(&work.join("repo"), &job.scope_paths)?;
    agent.prepare(work, skill_dir_of(job)?, job.new_flow && job.skill == "full" && !job.phase_prompts.is_empty())
}

pub(super) async fn audit_prepared(
    place: ScanPlace<'_>,
    resume: Option<Resume>,
    minute: Duration,
    on_event: OnEvent<'_>,
) -> Result<Report, String> {
    let ScanPlace { tools, job, work, stop, .. } = place;
    if job.verify_only {
        return verify_fixes(place, resume.as_ref(), minute, on_event).await;
    }
    let phased = job.skill == "full" && !job.phase_prompts.is_empty();
    if phased {
        return run_phases(place, resume.as_ref(), minute, on_event).await;
    }

    let access = Access::EditWork { sub_agents: job.skill == "full" };
    let run = place.agent_run(access, &job.prompt, budget_for(job), AGENT_TIMEOUT, "agent", Trace::Phase(None));
    let (outcome, _) = edit_run(place, run).await?;
    let end = match outcome.end {
        End::Failed { said, .. } => return Err(said),
        End::Stopped => return Err(STOPPED.to_string()),
        End::TimedOut { minutes } => return Err(timed_out_message("The audit", minutes, place.agent)),
        end => end,
    };
    // -----
    // A scan whose budget ran out ends as a Partial Scan when the audit had already written its
    // report, with the files it left (the engine reads the report's `PARTIAL:` line). `claude` stops
    // the run the moment its limit is hit and tells the skill nothing, so a report is there only when
    // the skill wrote one before that. Without one the error says the cap was reached, not that a
    // file is missing. This is the single-prompt path only: a Phased Scan never ends this way.
    // -----
    let capped = end == End::BudgetSpent;
    if job.skill == "full" {
        fix_findings(work);
    }
    write_scan_details(job, work);
    let report = match collect(work) {
        Ok(report) => report,
        Err(_) if capped => return Err(cap_reached_message(budget_for(job))),
        Err(error) => return Err(error),
    };
    if job.skill == "full" {
        validate_full(tools, work, stop).await.map_err(CheckFailure::message).map_err(|error| {
            if capped {
                format!(
                    "The Budget cap was reached (${}) before the audit finished, and what it left did not pass the check. {error}",
                    budget_for(job)
                )
            } else {
                error
            }
        })?;
    }
    Ok(report)
}

fn safe_scope_path(path: &str) -> bool {
    let part_ok = |part: &str| {
        !part.is_empty() && part != "." && part != ".." && part.chars().all(|c| c.is_ascii_alphanumeric() || "._@+=~-".contains(c))
    };
    !path.is_empty() && path.len() <= 200 && !path.starts_with('-') && path.split('/').all(part_ok)
}

pub(super) fn check_scope(repo: &Path, scope_paths: &[String]) -> Result<(), String> {
    let root = fs::canonicalize(repo).map_err(|e| format!("Could not read the cloned repository: {e}"))?;
    let mut missing = Vec::new();
    for path in scope_paths {
        if !safe_scope_path(path) {
            return Err(format!(
                "This runner will not scan the folder \"{path}\": write folders from the repository's root, like apps/api."
            ));
        }
        match fs::canonicalize(repo.join(path)) {
            Ok(found) if found.is_dir() && found.starts_with(&root) => {}
            _ => missing.push(path.as_str()),
        }
    }
    if missing.is_empty() {
        return Ok(());
    }
    let names = missing.iter().map(|path| format!("\"{path}\"")).collect::<Vec<_>>().join(", ");
    let which = if missing.len() == scope_paths.len() { "None of the folders you asked for is" } else { "These folders are not" };
    Err(format!("{which} in this repository: {names}. Folder names are written from the repository's root, like apps/api, and the folder must exist at the branch or commit that is scanned. Fix the list and scan again."))
}
