use super::agent::{Access, Agent, AgentRun, End, Trace, AGENT_TIMEOUT};
use super::checks::{validate_full, CheckFailure};
use super::clone::{clone_repo, safe_ref};
use super::control::{OnEvent, Stop, STOPPED};
use super::details::write_scan_details;
use super::files::{collect, Report};
use super::fixes::fix_findings;
use super::job::{safe_handover_name, Job, Source};
use super::phases::{edit_run, phase_minute, run_phases};
use super::resume::{execute_resume, Resume};
use super::saved::{only_for_the_person, Places};
use super::spend::{budget_for, cap_reached_message, timed_out_message};
use super::tools::Tools;
use super::untrusted::strip_untrusted;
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
    agent.ready(job.new_flow, stop).await.map_err(|not_ready| not_ready.0)?;
    let work = &places.new_folder(&job.scan_id);
    if job.resume {
        skill_dir_of(job)?;
        return execute_resume(tools, agent, job, work, &places.old, on_event, stop).await;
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
        Some((clone_url, git_ref, helper)) => clone_repo(work, &clone_url, &git_ref, helper.as_ref(), stop).await?,
        None => tokio::select! {
            read = read_archive(token, &job.scan_id, work) => read?,
            _ = stop.stopped() => return Err(STOPPED.to_string()),
        },
    }
    audit(tools, agent, job, work, phase_minute(), on_event, stop).await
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
#[allow(clippy::too_many_arguments)]
pub(super) async fn audit(
    tools: &Tools,
    agent: &dyn Agent,
    job: &Job,
    work: &Path,
    minute: Duration,
    on_event: OnEvent<'_>,
    stop: &Stop,
) -> Result<Report, String> {
    prepare(agent, job, work)?;
    audit_prepared(tools, agent, job, work, None, minute, on_event, stop).await
}

pub(super) fn prepare(agent: &dyn Agent, job: &Job, work: &Path) -> Result<(), String> {
    strip_untrusted(&work.join("repo")).map_err(|e| format!("Could not clean the cloned repository: {e}"))?;
    check_scope(&work.join("repo"), &job.scope_paths)?;
    agent.prepare(work, skill_dir_of(job)?, job.new_flow && job.skill == "full" && !job.phase_prompts.is_empty())
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn audit_prepared(
    tools: &Tools,
    agent: &dyn Agent,
    job: &Job,
    work: &Path,
    resume: Option<Resume>,
    minute: Duration,
    on_event: OnEvent<'_>,
    stop: &Stop,
) -> Result<Report, String> {
    let phased = job.skill == "full" && !job.phase_prompts.is_empty();
    if phased {
        return run_phases(tools, agent, job, work, resume.as_ref(), minute, on_event, stop).await;
    }

    let full = job.skill == "full";
    let run = AgentRun {
        access: Access::EditWork { sub_agents: full },
        prompt: &job.prompt,
        budget_usd: budget_for(job),
        budget_is_a_limit: full,
        limit: AGENT_TIMEOUT,
        model: &job.model,
        effort: &job.effort,
        work,
        name: "agent",
        trace: Trace::Phase(None),
        stop,
    };
    let (outcome, _) = edit_run(agent, work, run).await?;
    let end = match outcome.end {
        End::Failed { said, .. } => return Err(said),
        End::Stopped => return Err(STOPPED.to_string()),
        End::TimedOut { minutes } => return Err(timed_out_message("The audit", minutes)),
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
