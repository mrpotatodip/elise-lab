use super::files::agent_text;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::Path;

const ANSWERS_DIR: &str = "answers";

#[derive(Serialize, Deserialize)]
struct Kept {
    key: String,
    job: Value,
    answer: Value,
    #[serde(default)]
    in_part: bool,
}

fn is_key_of(key: &str, job: &Value) -> bool {
    let Some(rest) = job["kind"].as_str().and_then(|kind| key.strip_prefix(kind)) else {
        return false;
    };
    rest.is_empty() || rest.strip_prefix('-').is_some_and(|number| !number.is_empty() && number.chars().all(|c| c.is_ascii_digit()))
}

fn read_one(path: &Path) -> Option<Kept> {
    let kept: Kept = serde_json::from_str(&agent_text(path)?).ok()?;
    let named = path.file_name()?.to_str()? == format!("{}.json", kept.key);
    (named && kept.answer.is_object() && is_key_of(&kept.key, &kept.job)).then_some(kept)
}

pub(super) struct KeptAnswers(HashMap<String, Kept>);

impl KeptAnswers {
    pub(super) fn read(work: &Path) -> KeptAnswers {
        let entries = fs::read_dir(work.join(ANSWERS_DIR)).into_iter().flatten().flatten();
        KeptAnswers(entries.filter_map(|entry| read_one(&entry.path())).map(|kept| (kept.key.clone(), kept)).collect())
    }

    pub(super) fn keys(&self) -> impl Iterator<Item = &str> {
        self.0.keys().map(String::as_str)
    }

    pub(super) fn key_of(&self, job: &Value) -> Option<String> {
        self.0.values().filter(|kept| &kept.job == job).map(|kept| kept.key.clone()).min()
    }

    pub(super) fn take(&mut self, key: &str, job: &Value) -> Option<(Value, bool)> {
        if &self.0.get(key)?.job != job {
            return None;
        }
        self.0.remove(key).map(|kept| (kept.answer, kept.in_part))
    }
}

pub(super) fn keep_answer(work: &Path, key: &str, job: &Value, answer: &Value, in_part: bool) -> Result<(), String> {
    let folder = work.join(ANSWERS_DIR);
    let partial = folder.join(format!("{key}.tmp"));
    let kept = Kept { key: key.to_string(), job: job.clone(), answer: answer.clone(), in_part };
    let failed = |e: String| format!("Could not save the answer of an Agent run: {e}");
    let text = serde_json::to_string(&kept).map_err(|e| failed(e.to_string()))?;
    fs::create_dir_all(&folder)
        .and_then(|()| fs::write(&partial, text))
        .and_then(|()| fs::rename(&partial, folder.join(format!("{key}.json"))))
        .map_err(|e| failed(e.to_string()))
}

pub(super) fn drop_answer(work: &Path, key: &str) {
    let _ = fs::remove_file(work.join(ANSWERS_DIR).join(format!("{key}.json")));
}
