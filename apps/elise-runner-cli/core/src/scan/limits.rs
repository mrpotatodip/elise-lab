use super::files::copy_dir;
use super::job::Job;
use super::tools::Tools;
use std::fs;
use std::path::Path;

// What an Agent run is offered, a list for each kind of run: Claude Code gives it these built-in
// tools and no other, so no shell and no web (the repository is untrusted). None is approved in
// advance with `--allowedTools`: a bare `Read` rule allows any path, while without one reading and
// searching work only inside the work folder and anything else is refused (nobody is there to
// approve it). Writing is allowed by the permission mode, only inside the work folder.
pub(super) const ONE_AGENT_TOOLS: &[&str] = &["Read", "Glob", "Grep", "Skill", "Write", "Edit"];
pub(super) const SUB_AGENT_TOOLS: &[&str] = &["Read", "Glob", "Grep", "Skill", "Write", "Edit", "Agent"];

pub(super) const READ_ONLY_TOOLS: &[&str] = &["Read", "Glob", "Grep"];

// The only settings the agent reads. The person's own Claude Code settings would add their allow
// rules (one for daily work could let a repository's README reach outside the work folder), so a
// scan loads the project source only: the file this app writes into the work folder, with the
// audit skill beside it. The person's login is not a setting and stays. Their user, local and
// plugin settings and `~/.claude/skills` are not loaded.
// This file grants nothing; it only denies: programs that start others or use the network, git
// commands that reach a remote, web fetches, the places credentials live, and edits to itself.
pub(super) const AGENT_DENY_RULES: [&str; 34] = [
    "Bash(curl:*)",
    "Bash(wget:*)",
    "Bash(nc:*)",
    "Bash(ncat:*)",
    "Bash(ssh:*)",
    "Bash(scp:*)",
    "Bash(sftp:*)",
    "Bash(ftp:*)",
    "Bash(telnet:*)",
    "Bash(sh:*)",
    "Bash(bash:*)",
    "Bash(zsh:*)",
    "Bash(env:*)",
    "Bash(xargs:*)",
    "Bash(python:*)",
    "Bash(python3:*)",
    "Bash(node:*)",
    "Bash(npm:*)",
    "Bash(npx:*)",
    "Bash(pnpm:*)",
    "Bash(git push:*)",
    "Bash(git fetch:*)",
    "Bash(git pull:*)",
    "Bash(git remote:*)",
    "WebFetch",
    "WebSearch",
    "Read(~/.ssh/**)",
    "Read(~/.aws/**)",
    "Read(~/.config/**)",
    "Read(~/.claude/**)",
    "Read(//etc/**)",
    "Read(//proc/**)",
    "Edit(.claude/**)",
    "Write(.claude/**)",
];
pub(super) const OTHER_AGENTS_WORK: [&str; 7] = [
    "Read(./out/**)",
    "Read(./answers/**)",
    "Read(./checkpoint-out/**)",
    "Read(./checkpoint-out-b/**)",
    "Read(./*.log)",
    "Read(./*.err)",
    "Read(./*.jsonl)",
];
const AGENT_SETTINGS_FILE: &str = ".claude/settings.json";

// Files a repository may carry that change how Claude Code behaves or reach outside the clone.
const AGENT_CONFIG_NAMES: [&str; 4] = [".claude", "CLAUDE.md", "CLAUDE.local.md", ".mcp.json"];

// -----
// Takes out of the clone, at any depth, what a repository could use against this computer: a
// symlink (git keeps them, so `x -> ~/.ssh/id_ed25519` would let the agent read a file outside
// the clone) and the files that configure Claude Code (a nested CLAUDE.md is loaded when the
// agent reads that folder). `.git` is left alone. Links are never followed.
// -----
pub(super) fn strip_untrusted(dir: &Path) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let kind = entry.file_type()?;
        let name = entry.file_name();
        if kind.is_symlink() {
            fs::remove_file(&path)?;
        } else if AGENT_CONFIG_NAMES.iter().any(|n| name == *n) {
            if kind.is_dir() {
                fs::remove_dir_all(&path)?;
            } else {
                fs::remove_file(&path)?;
            }
        } else if kind.is_dir() && name != ".git" {
            strip_untrusted(&path)?;
        }
    }
    Ok(())
}

// -----
// The bundled skill goes into the work folder's `.claude/skills`, where the project settings
// source finds it by name. It is not copied into the person's `~/.claude/skills`: that folder is
// theirs, and a scan does not load it. The skill's own `node ~/.claude/skills/...` validator
// step has no copy to run here, and `node` is not allowed to the agent anyway; the app runs the
// full audit's validators itself (`validate_full`). A copy that is already there is replaced.
// -----
pub(super) fn install_skill(tools: &Tools, skill_dir: &str, work: &Path) -> Result<(), String> {
    let source = tools.skills.join(skill_dir);
    let target = work.join(".claude").join("skills").join(skill_dir);
    let _ = fs::remove_dir_all(&target);
    copy_dir(&source, &target).map_err(|e| format!("Could not install the audit skill from {}: {e}", source.display()))
}

// -----
// The settings file the agent loads in place of the person's own: deny rules only (see
// AGENT_DENY_RULES). The rules hold no quote or backslash, so they are joined without escaping.
// -----
pub(super) fn agent_settings_json(read_only_runs: bool) -> String {
    let others: &[&str] = if read_only_runs { &OTHER_AGENTS_WORK } else { &[] };
    let rules: Vec<String> = AGENT_DENY_RULES.iter().chain(others).map(|rule| format!("\"{rule}\"")).collect();
    format!("{{\"permissions\":{{\"deny\":[{}]}}}}\n", rules.join(","))
}

pub(super) fn write_agent_settings(work: &Path, read_only_runs: bool) -> Result<(), String> {
    let path = work.join(AGENT_SETTINGS_FILE);
    fs::create_dir_all(path.parent().unwrap_or(work)).map_err(|e| format!("Could not make the agent's settings folder: {e}"))?;
    fs::write(&path, agent_settings_json(read_only_runs)).map_err(|e| format!("Could not write the agent's settings: {e}"))
}

// -----
// Everything the agent is started with, apart from the prompt's place and the environment.
// `--setting-sources project` reads only the work folder's `.claude`. Never `user` or `local`
// (the person's rules), never `--bare` (it also drops the person's login).
// `--strict-mcp-config` with no `--mcp-config` and `--no-chrome` leave out the person's connected
// apps. `offered` goes in as one value, and naming `Glob` and `Grep` there is what gives a run
// search without a shell on macOS and Linux.
// -----
pub(super) fn agent_args(job: &Job, offered: &[&str], prompt: &str, budget_usd: f64) -> Vec<String> {
    let mut args = base_args(job, budget_usd);
    args.extend(["--permission-mode".to_string(), "acceptEdits".to_string()]);
    args.extend(["--tools".to_string(), offered.join(","), "--".to_string(), prompt.to_string()]);
    args
}

pub(super) fn read_only_args(job: &Job, answer_schema: &str, budget_usd: f64) -> Vec<String> {
    let mut args = base_args(job, budget_usd);
    args.extend(["--permission-mode".to_string(), "dontAsk".to_string()]);
    args.extend(["--json-schema".to_string(), answer_schema.to_string()]);
    args.extend(["--tools".to_string(), READ_ONLY_TOOLS.join(",")]);
    args
}

fn base_args(job: &Job, budget_usd: f64) -> Vec<String> {
    let mut args: Vec<String> = ["--print", "--output-format", "stream-json", "--verbose", "--no-session-persistence"]
        .into_iter()
        .chain(["--setting-sources", "project", "--strict-mcp-config", "--no-chrome"])
        .map(String::from)
        .collect();
    args.extend(["--model".to_string(), job.model.clone(), "--effort".to_string(), job.effort.clone()]);
    args.extend(["--max-budget-usd".to_string(), budget_usd.to_string()]);
    args
}
