use super::files::{agent_text, read_trimmed};
use super::job::Job;
use crate::scan_start::PROFILE;
use serde_json::{Map, Value};
use std::fs;
use std::path::Path;

const DETAILS_FILE: &str = "run-metadata.json";

fn marks_left_out(out: &Path) -> Option<u64> {
    let text = read_trimmed(out.join("hunt-packs").join("marks.json"))?;
    serde_json::from_str::<Value>(&text).ok()?["left_out"].as_u64()
}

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
    details.insert("profile".to_string(), PROFILE.into());
    details.insert("scope_paths".to_string(), job.scope_paths.clone().into());
    if let Some(left_out) = marks_left_out(&work.join("out")) {
        details.insert("marks_left_out".to_string(), left_out.into());
    }
    if details == written {
        return;
    }
    if let Ok(text) = serde_json::to_string_pretty(&details) {
        let _ = fs::write(&path, format!("{text}\n"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_count_of_marks_left_out_is_read_from_the_hunt_packs_and_absent_without_them() {
        let out = std::env::temp_dir().join(format!("elise-marks-left-out-{}", std::process::id()));
        let _ = fs::remove_dir_all(&out);
        assert_eq!(marks_left_out(&out), None);

        fs::create_dir_all(out.join("hunt-packs")).unwrap();
        fs::write(out.join("hunt-packs/marks.json"), r#"{"left_out":30,"marked":150}"#).unwrap();

        assert_eq!(marks_left_out(&out), Some(30));
        let _ = fs::remove_dir_all(&out);
    }
}
