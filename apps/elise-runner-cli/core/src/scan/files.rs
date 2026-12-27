use super::agent_runs::{agent_runs_by_phase, PhaseRuns};
use super::candidates::KEPT_FILE;
use super::early_check::EARLY_FILE;
use super::model;
use crate::hunt_packs::HUNT_PACKS_DIR;
use crate::repo_index::REPO_INDEX_FILE;
use crate::routes::ROUTE_LIST_FILE;
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::path::PathBuf;

const LOG_MAX: usize = 190_000;
const FILE_MAX: u64 = 1_900_000;
pub(super) const LIVE_FINDINGS_FILE: &str = "live-findings.jsonl";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Checkout {
    commit_sha: Option<String>,
    head_branch: Option<String>,
    kind: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Report {
    pub(super) state: &'static str,
    pub(super) error: Option<String>,
    pub(super) checkout: Option<Checkout>,
    pub(super) agent_log: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(super) usage: Vec<PhaseRuns>,
    pub(super) files: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) model: Option<String>,
}

pub(super) fn agent_text(path: &Path) -> Option<String> {
    path.symlink_metadata().ok().filter(|found| found.is_file())?;
    fs::read_to_string(path).ok()
}

pub(super) fn append_to_log(work: &Path, text: &str) {
    use std::io::Write;
    let Ok(mut log) = fs::OpenOptions::new().create(true).append(true).open(work.join("agent.log")) else {
        return;
    };
    let _ = log.write_all(text.as_bytes());
    if !text.ends_with('\n') {
        let _ = log.write_all(b"\n");
    }
}

pub(super) fn copy_out(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        if name == REPO_INDEX_FILE || name == ROUTE_LIST_FILE || name == HUNT_PACKS_DIR {
            continue;
        }
        let target = to.join(&name);
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

pub(super) fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

// -----
// The agent's own final report, which carries the usage. A failed scan sends it too: the
// agent spent its tokens either way. None when the agent never started.
// -----
pub(super) fn read_agent_log(work: &Path) -> Option<String> {
    let log = fs::read_to_string(work.join("agent.log")).ok()?;
    let log = log.trim();
    (!log.is_empty()).then(|| tail(log, LOG_MAX))
}

pub(super) fn read_trimmed(path: PathBuf) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_string())
}

// -----
// What the agent wrote, and what git said about the clone.
// -----
pub(super) fn collect(work: &Path) -> Result<Report, String> {
    let files = out_files(work)?;
    if !files.contains_key("REPORT.md") {
        let log = fs::read_to_string(work.join("agent.log")).unwrap_or_default();
        let err = fs::read_to_string(work.join("agent.err")).unwrap_or_default();
        return Err(format!(
            "The audit finished without writing REPORT.md. The agent was probably stopped by a permission. Agent output: {} {}",
            tail(err.trim(), 600),
            tail(log.trim(), 2400)
        ));
    }
    Ok(sent_report(work, files))
}

pub(super) fn sent_report(work: &Path, files: BTreeMap<String, String>) -> Report {
    Report {
        state: "succeeded",
        error: None,
        checkout: Some(Checkout {
            commit_sha: read_trimmed(work.join("repo.sha")),
            head_branch: read_trimmed(work.join("repo.branch")),
            kind: read_trimmed(work.join("repo.kind")),
        }),
        agent_log: read_agent_log(work),
        usage: agent_runs_by_phase(work),
        files,
        model: model::reported(work),
    }
}

pub(super) fn out_files(work: &Path) -> Result<BTreeMap<String, String>, String> {
    let mut files = BTreeMap::new();
    for entry in fs::read_dir(work.join("out")).map_err(|e| format!("Could not read the audit's output: {e}"))?.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let ok_name = name != LIVE_FINDINGS_FILE
            && name != KEPT_FILE
            && name != EARLY_FILE
            && name != REPO_INDEX_FILE
            && name != ROUTE_LIST_FILE
            && !name.is_empty()
            && name.len() <= 80
            && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
        let small = entry.metadata().map(|m| m.is_file() && m.len() <= FILE_MAX).unwrap_or(false);
        if ok_name && small {
            if let Ok(text) = fs::read_to_string(entry.path()) {
                files.insert(name, text);
            }
        }
    }
    Ok(files)
}

// -----
// The last `max` characters, so a long log keeps its end, where the error is.
// -----
pub(super) fn tail(text: &str, max: usize) -> String {
    let count = text.chars().count();
    if count <= max {
        return text.to_string();
    }
    text.chars().skip(count - max).collect()
}
