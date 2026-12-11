use reqwest::Url;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

const DEPTH: usize = 3;
const MOST: usize = 1000;
const USUAL_FOLDERS: [&str; 6] = ["Dev", "Developer", "Projects", "Code", "code", "src"];

#[derive(Serialize, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Checkout {
    pub path: String,
    pub remote: String,
}

pub fn default_dirs(home: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = USUAL_FOLDERS.iter().filter_map(|name| home.join(name).canonicalize().ok()).collect();
    dirs.sort();
    dirs.dedup();
    dirs
}

pub fn find_checkouts(dirs: &[PathBuf]) -> Vec<Checkout> {
    let mut found = Vec::new();
    for dir in dirs {
        walk(dir, DEPTH, &mut found);
    }
    found.sort();
    found.dedup();
    found.truncate(MOST);
    found
}

pub(super) fn has_no_pattern_characters(path: &str) -> bool {
    path.trim() == path && !path.contains(['[', ']', '(', ')', '*', '?', '{', '}', '\\'])
}

fn walk(dir: &Path, depth: usize, found: &mut Vec<Checkout>) {
    if dir.join(".git").is_dir() {
        if let Some(path) = dir.to_str().filter(|path| has_no_pattern_characters(path)) {
            let remote = origin_of(dir).unwrap_or_else(|| path.to_string());
            found.push(Checkout { path: path.to_string(), remote });
        }
        return;
    }
    if depth == 0 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let skipped = name.starts_with('.') || name == "node_modules" || name == "target";
        if !skipped && entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            walk(&entry.path(), depth - 1, found);
        }
    }
}

fn origin_of(dir: &Path) -> Option<String> {
    let config = fs::read_to_string(dir.join(".git").join("config")).ok()?;
    let url = config
        .lines()
        .map(str::trim)
        .skip_while(|line| *line != "[remote \"origin\"]")
        .skip(1)
        .take_while(|line| !line.starts_with('['))
        .find_map(|line| line.split_once('=').filter(|(key, _)| key.trim() == "url"))
        .map(|(_, value)| value.trim().to_string())?;
    (!url.is_empty()).then(|| without_login(url))
}

fn without_login(remote: String) -> String {
    match Url::parse(&remote) {
        Ok(mut url) if matches!(url.scheme(), "http" | "https") => {
            let _ = url.set_username("");
            let _ = url.set_password(None);
            url.to_string()
        }
        _ => remote,
    }
}
