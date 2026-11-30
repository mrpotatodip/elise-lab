use crate::repo_files::{list_files, RepoFile};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

pub const REPO_INDEX_FILE: &str = "repo-index.json";
const MAX_LINES: usize = 1800;

pub fn write_repo_index(repo: &Path, out: &Path, scope_paths: &[String]) -> std::io::Result<()> {
    fs::create_dir_all(out)?;
    let _ = fs::remove_file(out.join(REPO_INDEX_FILE));
    let listing = list_files(repo)?;
    fs::write(out.join(REPO_INDEX_FILE), index_text(&listing.files, listing.skipped, scope_paths))
}

pub(crate) fn in_scope(path: &str, scope_paths: &[String]) -> bool {
    scope_paths.iter().any(|scope| path == scope || path.strip_prefix(scope.as_str()).is_some_and(|rest| rest.starts_with('/')))
}

fn index_text(files: &[RepoFile], skipped: u64, scope_paths: &[String]) -> String {
    let (kind, entries) =
        if files.len() > MAX_LINES { ("folders", folder_entries(files, scope_paths)) } else { ("files", file_entries(files, scope_paths)) };
    let lines: Vec<String> = entries.iter().map(Value::to_string).collect();
    format!(
        "{{\"kind\":\"{kind}\",\"unreadable_skipped\":{skipped},\"scope_paths\":{},\"entries\":[\n{}\n]}}\n",
        json!(scope_paths),
        lines.join(",\n")
    )
}

fn file_entries(files: &[RepoFile], scope_paths: &[String]) -> Vec<Value> {
    files
        .iter()
        .map(|file| {
            let mut entry = json!({ "path": file.path, "bytes": file.bytes });
            match (file.lines, file.binary) {
                (Some(lines), _) => entry["lines"] = lines.into(),
                (None, true) => entry["binary"] = true.into(),
                (None, false) => entry["lines_unknown"] = true.into(),
            }
            if !scope_paths.is_empty() {
                entry["in_scope"] = in_scope(&file.path, scope_paths).into();
            }
            entry
        })
        .collect()
}

fn folder_entries(files: &[RepoFile], scope_paths: &[String]) -> Vec<Value> {
    let depth_of = |file: &RepoFile| file.path.matches('/').count();
    let mut depth = files.iter().map(depth_of).max().unwrap_or(0);
    loop {
        let mut folders: BTreeMap<String, (u64, u64, u64)> = BTreeMap::new();
        for file in files {
            let parts: Vec<&str> = file.path.split('/').collect();
            let folder = parts[..depth_of(file).min(depth)].join("/");
            let entry = folders.entry(if folder.is_empty() { ".".into() } else { folder }).or_default();
            entry.0 += 1;
            entry.1 += file.lines.unwrap_or(0);
            entry.2 += u64::from(in_scope(&file.path, scope_paths));
        }
        if folders.len() <= MAX_LINES || depth == 0 {
            return folders
                .into_iter()
                .map(|(folder, (count, lines, scoped))| {
                    let mut entry = json!({ "folder": folder, "files": count, "lines": lines });
                    if !scope_paths.is_empty() {
                        entry["in_scope_files"] = scoped.into();
                    }
                    entry
                })
                .collect();
        }
        depth -= 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(path: &str, lines: Option<u64>) -> RepoFile {
        RepoFile { path: path.into(), bytes: 10, lines, binary: lines.is_none() }
    }

    fn entries(text: &str) -> Vec<Value> {
        let parsed: Value = serde_json::from_str(text).unwrap();
        parsed["entries"].as_array().unwrap().clone()
    }

    #[test]
    fn every_file_is_listed_with_its_size_and_lines_and_a_binary_file_is_marked() {
        let text = index_text(&[file("a.ts", Some(4)), file("logo.png", None)], 0, &[]);

        assert_eq!(
            entries(&text),
            [json!({"path": "a.ts", "bytes": 10, "lines": 4}), json!({"path": "logo.png", "bytes": 10, "binary": true})]
        );
    }

    #[test]
    fn the_index_records_how_many_entries_could_not_be_read_and_marks_a_file_whose_lines_were_not_counted() {
        let big = RepoFile { path: "big.sql".into(), bytes: 9_000_000, lines: None, binary: false };

        let text = index_text(&[big], 3, &[]);

        let parsed: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(parsed["unreadable_skipped"], 3);
        assert_eq!(parsed["entries"][0], json!({"path": "big.sql", "bytes": 9_000_000, "lines_unknown": true}));
    }

    #[test]
    fn with_scope_paths_each_file_says_whether_it_is_inside_them() {
        let scope = ["apps/api".to_string()];
        let text = index_text(&[file("apps/api/a.ts", Some(1)), file("apps/api-old/b.ts", Some(1)), file("README.md", Some(1))], 0, &scope);

        let marks: Vec<_> = entries(&text).iter().map(|entry| entry["in_scope"].as_bool().unwrap()).collect();
        assert_eq!(marks, [true, false, false]);
    }

    #[test]
    fn a_repo_past_the_line_limit_gets_one_line_per_folder() {
        let mut files: Vec<_> = (0..1000).map(|n| file(&format!("src/a/f{n}.ts"), Some(2))).collect();
        files.extend((0..1000).map(|n| file(&format!("src/b/f{n}.ts"), Some(3))));
        files.push(file("top.md", Some(5)));

        let text = index_text(&files, 0, &["src/a".to_string()]);

        assert_eq!(
            entries(&text),
            [
                json!({"folder": ".", "files": 1, "lines": 5, "in_scope_files": 0}),
                json!({"folder": "src/a", "files": 1000, "lines": 2000, "in_scope_files": 1000}),
                json!({"folder": "src/b", "files": 1000, "lines": 3000, "in_scope_files": 0}),
            ]
        );
        assert!(text.lines().count() <= MAX_LINES);
    }
}
