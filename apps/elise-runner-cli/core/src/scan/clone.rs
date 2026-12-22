use super::control::{Stop, STOPPED};
use crate::git_token;
use std::fs;
use std::path::Path;
use std::time::Duration;
use tokio::process::Command;
use tokio::time::timeout;

const CLONE_TIMEOUT: Duration = Duration::from_secs(300);

pub(super) async fn clone_repo(
    work: &Path,
    repo: &str,
    git_ref: &str,
    diff_base: Option<&str>,
    helper: Option<&git_token::Helper>,
    stop: &Stop,
) -> Result<(), String> {
    let result = tokio::select! {
        result = timeout(CLONE_TIMEOUT, clone_steps(work, repo, git_ref, diff_base, helper)) => result,
        _ = stop.stopped() => return Err(STOPPED.to_string()),
    };
    result.map_err(|_| "Cloning took longer than 5 minutes.".to_string())?
}

async fn run_git(work: &Path, args: &[&str], helper: Option<&git_token::Helper>) -> Result<Result<Vec<u8>, String>, String> {
    let mut command = Command::new("git");
    command.args(args).current_dir(work).env("GIT_ALLOW_PROTOCOL", "https").env("GIT_TERMINAL_PROMPT", "0").kill_on_drop(true);
    if let Some(helper) = helper {
        helper.apply(&mut command);
    }
    let output = command.output().await.map_err(|e| format!("Could not run git: {e}. Is Git installed on this computer?"))?;
    if output.status.success() {
        return Ok(Ok(output.stdout));
    }
    Ok(Err(format!("git could not read the repository: {}", String::from_utf8_lossy(&output.stderr))))
}

pub(super) async fn git_step(work: &Path, args: &[&str], helper: Option<&git_token::Helper>) -> Result<Vec<u8>, String> {
    run_git(work, args, helper).await?
}

async fn clone_steps(
    work: &Path,
    repo: &str,
    git_ref: &str,
    diff_base: Option<&str>,
    helper: Option<&git_token::Helper>,
) -> Result<(), String> {
    let depth: &[&str] = if diff_base.is_some() { &[] } else { &["--depth", "1"] };
    let _ = fs::remove_dir_all(work.join("repo"));
    let _ = fs::remove_file(work.join("repo.kind"));
    let write = |name: &str, bytes: &[u8]| fs::write(work.join(name), bytes).map_err(|e| format!("Could not write {name}: {e}"));
    if git_ref.is_empty() {
        let args = [&["clone"], depth, &["--", repo, "repo"]].concat();
        git_step(work, &args, helper).await?;
    } else {
        fs::create_dir(work.join("repo")).map_err(|e| format!("Could not make the clone folder: {e}"))?;
        git_step(work, &["-C", "repo", "init", "-q"], helper).await?;
        git_step(work, &["-C", "repo", "remote", "add", "origin", repo], helper).await?;
        let as_branch = format!("refs/heads/{git_ref}");
        let fetch_branch = [&["-C", "repo", "fetch"], depth, &["origin", &as_branch]].concat();
        match run_git(work, &fetch_branch, helper).await? {
            Ok(_) => write("repo.kind", b"branch\n")?,
            Err(said) if said.contains("couldn't find remote ref") => {
                let fetch_other = [&["-C", "repo", "fetch"], depth, &["origin", git_ref]].concat();
                git_step(work, &fetch_other, helper).await?;
                write("repo.kind", b"other\n")?;
            }
            Err(said) => return Err(said),
        }
        git_step(work, &["-C", "repo", "checkout", "-q", "FETCH_HEAD"], helper).await?;
    }
    if let Some(base) = diff_base {
        let base_ref = format!("refs/heads/{base}:{}", super::changed_lines::BASE_REF);
        git_step(work, &["-C", "repo", "fetch", "origin", &base_ref], helper).await?;
    }
    write("repo.sha", &git_step(work, &["-C", "repo", "rev-parse", "HEAD"], helper).await?)?;
    write("repo.branch", &git_step(work, &["-C", "repo", "rev-parse", "--abbrev-ref", "HEAD"], helper).await?)?;
    Ok(())
}

pub(super) fn safe_ref(name: &str) -> bool {
    !name.is_empty() && name.len() <= 200 && !name.starts_with('-') && name.chars().all(|c| c.is_ascii_alphanumeric() || "._/-".contains(c))
}
