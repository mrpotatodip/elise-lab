use std::path::Path;
use std::process::{Command, Output};

#[derive(Debug, PartialEq, Eq)]
pub enum Unpushed {
    Branch(String),
    Commits { branch: Option<String>, count: u64 },
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct LocalWork {
    pub unpushed: Option<Unpushed>,
    pub changed: Vec<String>,
    pub untracked: bool,
}

fn git(dir: &Path, args: &[&str]) -> Option<Output> {
    Command::new("git").args(["--no-optional-locks", "-c", "core.quotePath=false"]).args(args).current_dir(dir).output().ok()
}

fn stdout_of(dir: &Path, args: &[&str]) -> Option<String> {
    let output = git(dir, args)?;
    output.status.success().then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

fn exists(dir: &Path, name: &str) -> Option<bool> {
    Some(git(dir, &["rev-parse", "-q", "--verify", name])?.status.success())
}

fn count(dir: &Path, range: &[&str]) -> Option<u64> {
    stdout_of(dir, &[&["rev-list", "--count"], range].concat())?.trim().parse().ok()
}

fn unpushed(dir: &Path, branch: Option<&str>) -> Option<Option<Unpushed>> {
    let local = branch.map(|branch| format!("refs/heads/{branch}")).unwrap_or_else(|| "HEAD".to_string());
    if !exists(dir, &local)? {
        return Some(None);
    }
    let ahead = match branch {
        Some(branch) => {
            let remote = format!("refs/remotes/origin/{branch}");
            if !exists(dir, &remote)? {
                return Some(Some(Unpushed::Branch(branch.to_string())));
            }
            count(dir, &[&format!("{remote}..{local}")])?
        }
        None => count(dir, &[&local, "--not", "--remotes=origin"])?,
    };
    Some((ahead > 0).then(|| Unpushed::Commits { branch: branch.map(str::to_string), count: ahead }))
}

pub fn look(dir: &Path, branch: Option<&str>) -> Option<LocalWork> {
    let status = stdout_of(dir, &["status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=untracked"])?;
    let (untracked, changed): (Vec<&str>, Vec<&str>) = status.lines().partition(|line| line.starts_with("??"));
    Some(LocalWork {
        unpushed: unpushed(dir, branch)?,
        changed: changed.iter().filter_map(|line| line.get(3..)).map(str::to_string).collect(),
        untracked: !untracked.is_empty(),
    })
}
