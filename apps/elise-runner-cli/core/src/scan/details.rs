use super::files::read_trimmed;
use super::fixes::agent_text;
use super::job::Job;
use serde_json::{Map, Value};
use std::fs;
use std::path::Path;

const DETAILS_FILE: &str = "run-metadata.json";

pub(super) fn write_scan_details(job: &Job, work: &Path) {
    if job.skill != "full" {
        return;
    }
    let path = work.join("out").join(DETAILS_FILE);
    let written = if path.symlink_metadata().is_ok() {
        match agent_text(&path).and_then(|text| serde_json::from_str::<Map<String, Value>>(&text).ok()) {
            Some(written) => written,
            None => return,
        }
    } else {
        Map::new()
    };
    let mut details = written.clone();
    if let Some(commit) = read_trimmed(work.join("repo.sha")) {
        details.insert("commit".to_string(), commit.clone().into());
        details.insert("source_ref".to_string(), commit.into());
    }
    if let Some(profile) = &job.profile {
        details.insert("profile".to_string(), profile.clone().into());
    }
    details.insert("scope_paths".to_string(), job.scope_paths.clone().into());
    if details == written {
        return;
    }
    if let Ok(text) = serde_json::to_string_pretty(&details) {
        let _ = fs::write(&path, format!("{text}\n"));
    }
}
