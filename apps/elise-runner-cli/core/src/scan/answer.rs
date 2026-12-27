use super::checks::{run_skill_script, CheckFailure};
use super::control::Stop;
use super::tools::Tools;
use serde_json::Value;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

const CHECKING_DIR: &str = "answer-check";

pub(super) enum Refused {
    Answer(String),
    Environment(String),
}

pub(super) struct Refusals {
    keep_the_rest: bool,
    list: Vec<String>,
}

impl Refusals {
    pub(super) fn new(keep_the_rest: bool) -> Refusals {
        Refusals { keep_the_rest, list: Vec::new() }
    }

    pub(super) fn note(&mut self, whys: impl IntoIterator<Item = String>) {
        self.list.extend(whys);
    }

    pub(super) fn joined(&self) -> String {
        self.list.join(" ")
    }

    pub(super) fn into_list(self) -> Vec<String> {
        self.list
    }

    pub(super) fn refuse(&mut self, why: String) -> Result<(), String> {
        if !self.keep_the_rest {
            return Err(why);
        }
        self.list.push(why);
        Ok(())
    }
}

pub(super) fn distinct(items: impl Iterator<Item = String>) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    for item in items {
        if !item.is_empty() && !kept.contains(&item) {
            kept.push(item);
        }
    }
    kept
}

pub(super) fn from_the_root(path: &str) -> &str {
    path.trim_start_matches("./").trim_end_matches('/')
}

async fn passes_script(
    tools: &Tools,
    work: &Path,
    stop: &Stop,
    script: &str,
    name: &str,
    value: &Value,
    failed: &str,
) -> Result<(), Refused> {
    let folder = work.join(CHECKING_DIR);
    let path = folder.join(format!("{name}.json"));
    fs::create_dir_all(&folder)
        .and_then(|()| fs::write(&path, value.to_string()))
        .map_err(|e| Refused::Environment(format!("Could not write an answer to check it: {e}")))?;
    let checked = run_skill_script(tools, work, stop, script, std::slice::from_ref(&path), "an answer", failed).await;
    let _ = fs::remove_file(&path);
    checked.map_err(|failure| match failure {
        CheckFailure::Content(why) => Refused::Answer(why),
        CheckFailure::Environment(why) => Refused::Environment(why),
    })
}

pub(super) async fn check_record(tools: &Tools, work: &Path, stop: &Stop, name: &str, record: &Value) -> Result<(), Refused> {
    let failed = "the record did not pass the audit skill's own check (validate-findings.cjs)";
    passes_script(tools, work, stop, "validate-findings.cjs", name, &Value::Array(vec![record.clone()]), failed).await?;
    check_places(&work.join("repo"), record).map_err(Refused::Answer)
}

pub(super) async fn check_ledger(tools: &Tools, work: &Path, stop: &Stop, name: &str, ledger: &[Value]) -> Result<(), Refused> {
    let failed = "the ledger built from the answer did not pass the audit skill's own check (validate-coverage-ledger.cjs)";
    passes_script(tools, work, stop, "validate-coverage-ledger.cjs", name, &Value::Array(ledger.to_vec()), failed).await
}

pub(super) fn places_of(record: &Value) -> impl Iterator<Item = &Value> {
    ["trace", "evidence"].into_iter().flat_map(|list| record[list].as_array().into_iter().flatten())
}

pub(super) fn in_repo(repo: &Path, path: &str) -> Option<PathBuf> {
    let relative = !Path::new(path).is_absolute() && !path.split('/').any(|part| part.is_empty() || part == "." || part == "..");
    let root = fs::canonicalize(repo).ok()?;
    fs::canonicalize(root.join(path)).ok().filter(|found| relative && found.starts_with(&root))
}

fn line_count(path: &Path) -> std::io::Result<u64> {
    let mut reader = BufReader::new(fs::File::open(path)?);
    let (mut newlines, mut open) = (0, false);
    loop {
        let bytes = reader.fill_buf()?;
        let Some(last) = bytes.last() else { return Ok(newlines + u64::from(open)) };
        open = *last != b'\n';
        newlines += bytes.iter().filter(|byte| **byte == b'\n').count() as u64;
        let read = bytes.len();
        reader.consume(read);
    }
}

pub(super) fn clean_places(repo: &Path, record: &mut Value) {
    for list in ["trace", "evidence"] {
        let Some(places) = record[list].as_array_mut() else { continue };
        for place in places {
            let Some(file) = place["file"].as_str() else { continue };
            let plain = from_the_root(file);
            let stripped = plain.strip_prefix("repo/").filter(|rest| in_repo(repo, plain).is_none() && in_repo(repo, rest).is_some());
            let cleaned = stripped.unwrap_or(plain).to_string();
            place["file"] = Value::String(cleaned);
        }
    }
}

pub(super) fn check_places(repo: &Path, record: &Value) -> Result<(), String> {
    for place in places_of(record) {
        let file = place["file"].as_str().unwrap_or_default();
        let Some(found) = in_repo(repo, file).filter(|found| found.is_file()) else {
            return Err(format!("{file} is not a file of the repository. Write paths from the repository's root."));
        };
        let line = place["line"].as_u64().unwrap_or(0);
        let lines = line_count(&found).map_err(|e| format!("{file} could not be read: {e}"))?;
        if line == 0 || line > lines {
            return Err(format!("{file} has {lines} lines, so it has no line {line}."));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_path_with_repo_in_front_is_stored_from_the_repo_root() {
        let repo = std::env::temp_dir().join(format!("elise-clean-paths-{}", std::process::id())).join("repo");
        fs::create_dir_all(repo.join("src")).unwrap();
        fs::write(repo.join("src/a.ts"), "x\n").unwrap();
        let mut record = json!({
            "trace": [{"file": "repo/src/a.ts", "line": 1}, {"file": "./src/a.ts", "line": 1}],
            "evidence": [{"file": "src/a.ts", "line": 1}]
        });

        clean_places(&repo, &mut record);

        assert_eq!(record["trace"][0]["file"], "src/a.ts");
        assert_eq!(record["trace"][1]["file"], "src/a.ts");
        assert_eq!(record["evidence"][0]["file"], "src/a.ts");
        let _ = fs::remove_dir_all(repo.parent().unwrap());
    }
}
