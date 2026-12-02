use super::checks::{run_skill_script, CheckFailure};
use super::control::Stop;
use super::tools::Tools;
use serde_json::Value;
use std::fs;
use std::path::Path;

const CHECKING_DIR: &str = "answer-check";
const READ_MAX: u64 = 8_000_000;

pub(super) enum Refused {
    Answer(String),
    Environment(String),
}

pub(super) async fn check_record(tools: &Tools, work: &Path, stop: &Stop, name: &str, record: &Value) -> Result<(), Refused> {
    let folder = work.join(CHECKING_DIR);
    let path = folder.join(format!("{name}.json"));
    fs::create_dir_all(&folder)
        .and_then(|()| fs::write(&path, Value::Array(vec![record.clone()]).to_string()))
        .map_err(|e| Refused::Environment(format!("Could not write an answer to check it: {e}")))?;
    let checked = run_skill_script(
        tools,
        work,
        stop,
        "validate-findings.cjs",
        std::slice::from_ref(&path),
        "an answer",
        "the record did not pass the audit skill's own check (validate-findings.cjs)",
    )
    .await;
    let _ = fs::remove_file(&path);
    checked.map_err(|failure| match failure {
        CheckFailure::Content(why) => Refused::Answer(why),
        CheckFailure::Environment(why) => Refused::Environment(why),
    })?;
    check_places(&work.join("repo"), record).map_err(Refused::Answer)
}

pub(super) fn places_of(record: &Value) -> impl Iterator<Item = &Value> {
    ["trace", "evidence"].into_iter().flat_map(|list| record[list].as_array().into_iter().flatten())
}

fn check_places(repo: &Path, record: &Value) -> Result<(), String> {
    let root = fs::canonicalize(repo).map_err(|e| format!("the repository could not be read: {e}"))?;
    for place in places_of(record) {
        let file = place["file"].as_str().unwrap_or_default();
        let found = fs::canonicalize(root.join(file)).ok().filter(|found| found.starts_with(&root));
        let relative = !Path::new(file).is_absolute() && !file.split('/').any(|part| part.is_empty() || part == "." || part == "..");
        let Some(found) = found.filter(|found| relative && found.is_file()) else {
            return Err(format!("{file} is not a file of the repository. Write paths from the repository's root."));
        };
        let line = place["line"].as_u64().unwrap_or(0);
        if fs::metadata(&found).is_ok_and(|found| found.len() > READ_MAX) {
            continue;
        }
        let bytes = fs::read(&found).map_err(|e| format!("{file} could not be read: {e}"))?;
        let newlines = bytes.iter().filter(|byte| **byte == b'\n').count() as u64;
        let lines = newlines + u64::from(bytes.last().is_some_and(|byte| *byte != b'\n'));
        if line == 0 || line > lines {
            return Err(format!("{file} has {lines} lines, so it has no line {line}."));
        }
    }
    Ok(())
}
