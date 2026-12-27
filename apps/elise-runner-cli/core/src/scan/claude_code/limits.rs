use super::super::files::copy_dir;
use std::fs;
use std::path::Path;

// What an Agent run is offered, a list for each kind of run: Claude Code gives it these built-in
// tools and no other, so no shell and no web (the repository is untrusted). None is approved in
// advance with `--allowedTools`: a bare `Read` rule allows any path, while without one reading and
// searching work only inside the work folder and anything else is refused (nobody is there to
// approve it). Writing is allowed by the permission mode, only inside the work folder.
pub(in super::super) const ONE_AGENT_TOOLS: &[&str] = &["Read", "Glob", "Grep", "Skill", "Write", "Edit"];
pub(in super::super) const SUB_AGENT_TOOLS: &[&str] = &["Read", "Glob", "Grep", "Skill", "Write", "Edit", "Agent"];

pub(super) const READ_ONLY_TOOLS: &[&str] = &["Read", "Glob", "Grep"];

// The only settings the agent reads. The person's own Claude Code settings would add their allow
// rules (one for daily work could let a repository's README reach outside the work folder), so a
// scan loads the project source only: the file this app writes into the work folder, with the
// audit skill beside it. The person's login is not a setting and stays. Their user, local and
// plugin settings and `~/.claude/skills` are not loaded.
// This file grants nothing; it only denies: programs that start others or use the network, git
// commands that reach a remote, web fetches, the places credentials live, and edits to itself.
pub(in super::super) const AGENT_DENY_RULES: [&str; 34] = [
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
const OTHER_AGENTS_WORK: [&str; 7] = [
    "Read(./out/**)",
    "Read(./answers/**)",
    "Read(./checkpoint-out/**)",
    "Read(./checkpoint-out-b/**)",
    "Read(./*.log)",
    "Read(./*.err)",
    "Read(./*.jsonl)",
];
const AGENT_SETTINGS_FILE: &str = ".claude/settings.json";

// -----
// The bundled skill goes into the work folder's `.claude/skills`, where the project settings
// source finds it by name. It is not copied into the person's `~/.claude/skills`: that folder is
// theirs, and a scan does not load it. The skill's own `node ~/.claude/skills/...` validator
// step has no copy to run here, and `node` is not allowed to the agent anyway; the app runs the
// full audit's validators itself (`validate_full`). A copy that is already there is replaced.
// -----
pub(super) fn install_skill(skills: &Path, skill_dir: &str, work: &Path) -> Result<(), String> {
    let source = skills.join(skill_dir);
    let target = work.join(".claude").join("skills").join(skill_dir);
    let _ = fs::remove_dir_all(&target);
    copy_dir(&source, &target).map_err(|e| format!("Could not install the audit skill from {}: {e}", source.display()))
}

// -----
// The settings file the agent loads in place of the person's own: deny rules only (see
// AGENT_DENY_RULES). The rules hold no quote or backslash, so they are joined without escaping.
// -----
pub(in super::super) fn agent_settings_json(read_only_runs: bool) -> String {
    let others: &[&str] = if read_only_runs { &OTHER_AGENTS_WORK } else { &[] };
    let rules: Vec<String> = AGENT_DENY_RULES.iter().chain(others).map(|rule| format!("\"{rule}\"")).collect();
    format!("{{\"permissions\":{{\"deny\":[{}]}}}}\n", rules.join(","))
}

pub(in super::super) fn write_agent_settings(work: &Path, read_only_runs: bool) -> Result<(), String> {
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
pub(in super::super) fn agent_args(model: &str, effort: &str, offered: &[&str], prompt: &str, budget_usd: f64) -> Vec<String> {
    let mut args = base_args(model, effort, budget_usd);
    args.extend(["--permission-mode".to_string(), "acceptEdits".to_string()]);
    args.extend(["--tools".to_string(), offered.join(","), "--".to_string(), prompt.to_string()]);
    args
}

pub(super) fn read_only_args(model: &str, effort: &str, answer_schema: &str, files: bool, budget_usd: f64) -> Vec<String> {
    let mut args = base_args(model, effort, budget_usd);
    args.extend(["--permission-mode".to_string(), "dontAsk".to_string()]);
    args.extend(["--json-schema".to_string(), answer_schema.to_string()]);
    let offered = if files { READ_ONLY_TOOLS.join(",") } else { String::new() };
    args.extend(["--tools".to_string(), offered]);
    args
}

pub(super) fn model_probe_args(model: &str, effort: &str) -> Vec<String> {
    let mut args = base_args(model, effort, 0.01);
    args.extend(["--tools".to_string(), READ_ONLY_TOOLS.join(","), "--".to_string(), "/cost".to_string()]);
    args
}

fn base_args(model: &str, effort: &str, budget_usd: f64) -> Vec<String> {
    let mut args: Vec<String> = ["--print", "--output-format", "stream-json", "--verbose", "--no-session-persistence"]
        .into_iter()
        .chain(["--setting-sources", "project", "--strict-mcp-config", "--no-chrome"])
        .map(String::from)
        .collect();
    args.extend(["--model".to_string(), model.to_string(), "--effort".to_string(), effort.to_string()]);
    args.extend(["--max-budget-usd".to_string(), budget_usd.to_string()]);
    args
}
