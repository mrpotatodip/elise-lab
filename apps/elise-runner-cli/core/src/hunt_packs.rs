use crate::code_marks::{find_marks, marks_text, Mark};
use crate::repo_files::{list_files, RepoFile};
use crate::repo_index::in_scope;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::io::Read;
use std::path::Path;

pub const HUNT_PACKS_DIR: &str = "hunt-packs";
pub const NO_TEXT: &str = "No file text in this pack: every file is listed by path only. Read the files from the repository.";
const MAX_LINES: u64 = 1800;
const MAX_FILE_BYTES: u64 = 400_000;
const MAX_LINE_CHARS: usize = 2000;

pub const PROMPT_PACK_MAX: usize = 300_000;

pub fn write_hunt_packs(repo: &Path, out: &Path, scope_paths: &[String]) -> std::io::Result<()> {
    write_packs(repo, out, scope_paths, false)
}

pub fn write_hunt_packs_splitting_unfit_groups(repo: &Path, out: &Path, scope_paths: &[String]) -> std::io::Result<()> {
    write_packs(repo, out, scope_paths, true)
}

fn write_packs(repo: &Path, out: &Path, scope_paths: &[String], keep_places_fitting: bool) -> std::io::Result<()> {
    let folder = out.join(HUNT_PACKS_DIR);
    let _ = fs::remove_dir_all(&folder);
    let read = |name: &str| fs::read_to_string(out.join(name)).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok());
    let (Some(ledger), Some(assignments)) = (read("coverage-ledger.json"), read("hunter-assignments.json")) else {
        return Ok(());
    };
    let mut paths_of: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut unit_of: HashMap<&str, &Value> = HashMap::new();
    for unit in ledger.as_array().into_iter().flatten() {
        let paths = unit["starting_paths"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        if let Some(id) = unit["coverage_id"].as_str() {
            paths_of.insert(id, paths);
            unit_of.insert(id, unit);
        }
    }
    let files: Vec<RepoFile> =
        list_files(repo)?.files.into_iter().filter(|file| scope_paths.is_empty() || in_scope(&file.path, scope_paths)).collect();
    fs::create_dir_all(&folder)?;
    let found = find_marks(repo, &files);
    fs::write(
        folder.join("marks.json"),
        serde_json::json!({ "marked": found.marks.len() + found.left_out, "left_out": found.left_out }).to_string(),
    )?;
    let pack_of = |ids: &[&str]| {
        let starts: Vec<&str> = ids.iter().flat_map(|id| paths_of.get(id).cloned().unwrap_or_default()).collect();
        let mine: Vec<Mark> = found.marks.iter().filter(|mark| starts.iter().any(|start| under(&mark.file, start))).cloned().collect();
        format!("{}{}", pack_text(repo, &files, &starts), marks_text(&mine))
    };
    let mut groups: Vec<Vec<&str>> = Vec::new();
    let mut changed = false;
    for group in assignments["groups"].as_array().into_iter().flatten() {
        let ids: Vec<&str> = group["coverage_ids"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let mut places: Vec<(&str, Vec<&str>)> = Vec::new();
        for id in &ids {
            let surface = unit_of.get(id).and_then(|unit| unit["surface"].as_str()).unwrap_or_default();
            match places.iter_mut().find(|(seen, _)| *seen == surface) {
                Some((_, in_place)) => in_place.push(id),
                None => places.push((surface, vec![id])),
            }
        }
        if keep_places_fitting && places.len() > 1 && !pack_is_whole_text(&pack_of(&ids), PROMPT_PACK_MAX) {
            groups.extend(places.into_iter().map(|(_, in_place)| in_place));
            changed = true;
        } else {
            groups.push(ids);
        }
    }
    for (at, ids) in groups.iter().enumerate() {
        fs::write(folder.join(format!("group-{}.md", at + 1)), pack_of(ids))?;
    }
    if changed {
        let listed: Vec<Value> = groups
            .iter()
            .enumerate()
            .map(|(at, ids)| {
                let mut subsystems: Vec<&str> =
                    ids.iter().filter_map(|id| unit_of.get(id).and_then(|unit| unit["subsystem"].as_str())).collect();
                subsystems.dedup();
                serde_json::json!({ "group": at + 1, "subsystems": subsystems, "coverage_ids": ids })
            })
            .collect();
        fs::write(out.join("hunter-assignments.json"), serde_json::json!({ "groups": listed }).to_string())?;
    }
    Ok(())
}

pub fn pack_is_whole_text(pack: &str, most: usize) -> bool {
    pack.len() <= most && !pack.starts_with(NO_TEXT) && !pack.contains(" (path only)\n")
}

fn under(path: &str, start: &str) -> bool {
    let start = start.trim_start_matches("./").trim_end_matches('/');
    path == start || path.strip_prefix(start).is_some_and(|rest| rest.starts_with('/'))
}

fn pack_text(repo: &Path, files: &[RepoFile], starts: &[&str]) -> String {
    let mut wanted = BTreeSet::new();
    for start in starts {
        let start = start.trim_start_matches("./").trim_end_matches('/');
        wanted.extend(
            files
                .iter()
                .filter(|file| file.path == start || file.path.strip_prefix(start).is_some_and(|rest| rest.starts_with('/')))
                .map(|file| (&file.path, file.bytes, file.lines)),
        );
    }
    let (mut text, mut used, mut any_text) = (String::new(), 0, false);
    for (path, bytes, lines) in wanted {
        let fits = lines.filter(|lines| *lines <= MAX_LINES && used + *lines <= MAX_LINES && bytes <= MAX_FILE_BYTES);
        let body = fits.and_then(|lines| read_capped(&repo.join(path)).map(|body| (lines, body)));
        match body {
            Some((lines, body)) => {
                used += lines;
                any_text = true;
                text.push_str(&format!("## {path}\n{body}{}\n", if body.ends_with('\n') { "" } else { "\n" }));
            }
            None => text.push_str(&format!("## {path} (path only)\n\n")),
        }
    }
    if any_text {
        text
    } else {
        format!("{NO_TEXT}\n\n{text}")
    }
}

fn read_capped(path: &Path) -> Option<String> {
    let mut body = String::new();
    fs::File::open(path).ok()?.take(MAX_FILE_BYTES + 1).read_to_string(&mut body).ok()?;
    (body.len() as u64 <= MAX_FILE_BYTES && body.lines().all(|line| line.chars().count() <= MAX_LINE_CHARS)).then_some(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clone_with(name: &str, ledger: &str) -> (std::path::PathBuf, std::path::PathBuf, std::path::PathBuf) {
        let root = std::env::temp_dir().join(format!("eliselab-huntpacks-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (repo, out) = (root.join("repo"), root.join("out"));
        fs::create_dir_all(repo.join("src")).unwrap();
        fs::create_dir_all(&out).unwrap();
        fs::write(out.join("coverage-ledger.json"), ledger).unwrap();
        fs::write(out.join("hunter-assignments.json"), r#"{"groups":[{"coverage_ids":["u1"]},{"coverage_ids":["u2"]}]}"#).unwrap();
        (root, repo, out)
    }

    const LEDGER: &str = r#"[{"coverage_id":"u1","starting_paths":["src","b.ts"]},{"coverage_id":"u2","starting_paths":["c.ts"]}]"#;

    #[test]
    fn each_group_gets_a_pack_of_whole_files_in_path_order() {
        let (root, repo, out) = clone_with("whole", LEDGER);
        fs::write(repo.join("src/z.ts"), "z\n").unwrap();
        fs::write(repo.join("src/a.ts"), "a\n").unwrap();
        fs::write(repo.join("b.ts"), "b").unwrap();
        fs::write(repo.join("c.ts"), "c\n").unwrap();
        fs::write(repo.join("other.ts"), "no\n").unwrap();

        write_hunt_packs(&repo, &out, &[]).unwrap();

        let pack = |n: u32| fs::read_to_string(out.join(format!("hunt-packs/group-{n}.md"))).unwrap();
        assert_eq!(pack(1), "## b.ts\nb\n\n## src/a.ts\na\n\n## src/z.ts\nz\n\n");
        assert_eq!(pack(2), "## c.ts\nc\n\n");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_big_file_a_binary_file_and_a_minified_file_are_listed_by_path_only() {
        let (root, repo, out) = clone_with("path-only", r#"[{"coverage_id":"u1","starting_paths":["big.ts","bin.png","min.js","ok.ts"]}]"#);
        fs::write(repo.join("big.ts"), "x\n".repeat(1801)).unwrap();
        fs::write(repo.join("bin.png"), [0u8, 1, 2]).unwrap();
        fs::write(repo.join("min.js"), "x".repeat(5000)).unwrap();
        fs::write(repo.join("ok.ts"), "ok\n").unwrap();

        write_hunt_packs(&repo, &out, &[]).unwrap();

        let pack = fs::read_to_string(out.join("hunt-packs/group-1.md")).unwrap();
        assert_eq!(pack, "## big.ts (path only)\n\n## bin.png (path only)\n\n## min.js (path only)\n\n## ok.ts\nok\n\n");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_file_that_would_pass_1800_lines_is_listed_by_path_and_a_later_file_that_still_fits_is_kept() {
        let (root, repo, out) = clone_with("cap", r#"[{"coverage_id":"u1","starting_paths":["a.ts","b.ts","c.ts"]}]"#);
        fs::write(repo.join("a.ts"), "x\n".repeat(1000)).unwrap();
        fs::write(repo.join("b.ts"), "x\n".repeat(900)).unwrap();
        fs::write(repo.join("c.ts"), "x\n").unwrap();

        write_hunt_packs(&repo, &out, &[]).unwrap();

        let pack = fs::read_to_string(out.join("hunt-packs/group-1.md")).unwrap();
        assert!(pack.starts_with("## a.ts\n"));
        assert!(pack.ends_with("## b.ts (path only)\n\n## c.ts\nx\n\n"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_pack_with_no_file_text_says_so_in_its_first_line() {
        let (root, repo, out) = clone_with("no-text", r#"[{"coverage_id":"u1","starting_paths":["big.ts"]}]"#);
        fs::write(repo.join("big.ts"), "x\n".repeat(1801)).unwrap();

        write_hunt_packs(&repo, &out, &[]).unwrap();

        let pack = fs::read_to_string(out.join("hunt-packs/group-1.md")).unwrap();
        assert_eq!(pack, format!("{NO_TEXT}\n\n## big.ts (path only)\n\n"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_file_over_the_byte_limit_is_listed_by_path_only() {
        let (root, repo, out) = clone_with("bytes", r#"[{"coverage_id":"u1","starting_paths":["wide.ts"]}]"#);
        fs::write(repo.join("wide.ts"), format!("{}\n", "x".repeat(300)).repeat(1500)).unwrap();

        write_hunt_packs(&repo, &out, &[]).unwrap();

        assert!(fs::read_to_string(out.join("hunt-packs/group-1.md")).unwrap().ends_with("## wide.ts (path only)\n\n"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn files_outside_the_scope_are_left_out() {
        let (root, repo, out) = clone_with("scope", LEDGER);
        fs::write(repo.join("src/a.ts"), "a\n").unwrap();
        fs::write(repo.join("b.ts"), "b\n").unwrap();

        write_hunt_packs(&repo, &out, &["src".to_string()]).unwrap();

        assert_eq!(fs::read_to_string(out.join("hunt-packs/group-1.md")).unwrap(), "## src/a.ts\na\n\n");
        let _ = fs::remove_dir_all(&root);
    }
}
