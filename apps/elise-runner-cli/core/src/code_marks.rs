use crate::repo_files::RepoFile;
use std::fs;
use std::path::Path;

pub const MAX_MARKS: usize = 120;

#[derive(Debug, Clone, PartialEq)]
pub struct Mark {
    pub file: String,
    pub line: u64,
    pub rule: &'static str,
}

pub struct Marks {
    pub marks: Vec<Mark>,
    pub left_out: usize,
}

const MAX_FILE_BYTES: u64 = 400_000;

const RULES: [(&str, &[&str]); 6] = [
    ("runs text as code", &["eval(", "new Function("]),
    (
        "runs a shell command",
        &["execSync(", "child_process.exec(", "Runtime.getRuntime().exec(", "os.system(", "shell=True", "shell: true"],
    ),
    ("writes raw HTML", &["dangerouslySetInnerHTML", ".innerHTML =", ".innerHTML="]),
    ("runs raw SQL", &["queryRawUnsafe(", "executeRawUnsafe(", "createStatement("]),
    ("turns off a certificate check", &["rejectUnauthorized: false", "verify=False", "InsecureSkipVerify"]),
    ("reads an object from bytes", &["ObjectInputStream", "pickle.loads(", "yaml.load("]),
];

pub fn holds_test_or_built_code(path: &str) -> bool {
    path.split('/').any(|part| matches!(part, "node_modules" | "test" | "tests" | "__tests__" | "target" | "build" | "dist"))
        || [".test.", ".spec.", ".min."].iter().any(|part| path.contains(part))
}

fn is_comment(line: &str) -> bool {
    let line = line.trim_start();
    ["//", "/*", "*", "#"].iter().any(|start| line.starts_with(start))
}

pub fn find_marks(repo: &Path, files: &[RepoFile]) -> Marks {
    let mut sorted: Vec<&RepoFile> =
        files.iter().filter(|file| !file.binary && file.bytes <= MAX_FILE_BYTES && !holds_test_or_built_code(&file.path)).collect();
    sorted.sort_by(|a, b| a.path.cmp(&b.path));
    let mut all = Vec::new();
    for file in sorted {
        let Ok(text) = fs::read_to_string(repo.join(&file.path)) else { continue };
        for (at, line) in text.lines().enumerate().filter(|(_, line)| !is_comment(line)) {
            for (rule, needles) in RULES {
                if needles.iter().any(|needle| line.contains(needle)) {
                    all.push(Mark { file: file.path.clone(), line: at as u64 + 1, rule });
                }
            }
        }
    }
    let left_out = all.len().saturating_sub(MAX_MARKS);
    all.truncate(MAX_MARKS);
    Marks { marks: all, left_out }
}

pub fn marks_text(marks: &[Mark]) -> String {
    if marks.is_empty() {
        return String::new();
    }
    let lines: Vec<String> = marks.iter().map(|mark| format!("- {}:{} {}", mark.file, mark.line, mark.rule)).collect();
    format!(
        "## Marked places\nFixed code rules marked these places as worth reading. A mark is a starting point, never a Finding: judge the code yourself.\n{}\n",
        lines.join("\n")
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hunt_packs::{write_hunt_packs, Groups};
    use crate::repo_files::list_files;
    use std::fs;

    fn work(name: &str, files: &[(&str, &str)]) -> (std::path::PathBuf, std::path::PathBuf, std::path::PathBuf) {
        let root = std::env::temp_dir().join(format!("eliselab-marks-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (repo, out) = (root.join("repo"), root.join("out"));
        fs::create_dir_all(&out).unwrap();
        for (path, text) in files {
            let path = repo.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        (root, repo, out)
    }

    #[test]
    fn a_code_rule_marks_the_line_and_skips_comments() {
        let (root, repo, _) = work("rules", &[("src/a.js", "const a = 1;\nconst b = eval(input);\n// eval(old)\nel.innerHTML = html;\n")]);

        let found = find_marks(&repo, &list_files(&repo).unwrap().files);

        assert_eq!(
            found.marks,
            [
                Mark { file: "src/a.js".into(), line: 2, rule: "runs text as code" },
                Mark { file: "src/a.js".into(), line: 4, rule: "writes raw HTML" },
            ]
        );
        assert_eq!(found.left_out, 0);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn marks_past_the_cap_are_counted_and_left_out() {
        let owned: Vec<(String, String)> = (0..MAX_MARKS + 30).map(|n| (format!("src/f{n:03}.js"), "eval(x);\n".to_string())).collect();
        let files: Vec<(&str, &str)> = owned.iter().map(|(path, text)| (path.as_str(), text.as_str())).collect();
        let (root, repo, _) = work("cap", &files);

        let found = find_marks(&repo, &list_files(&repo).unwrap().files);

        assert_eq!((found.marks.len(), found.left_out), (MAX_MARKS, 30));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_pack_lists_the_marks_of_its_files_as_starting_points_and_the_count_left_out_is_kept() {
        let (root, repo, out) = work("pack", &[("src/a.js", "eval(x);\n"), ("src/b.js", "eval(y);\n")]);
        fs::write(out.join("coverage-ledger.json"), r#"[{"coverage_id":"u1","starting_paths":["src/a.js"]}]"#).unwrap();
        fs::write(out.join("hunter-assignments.json"), r#"{"groups":[{"coverage_ids":["u1"]}]}"#).unwrap();

        write_hunt_packs(&repo, &out, &[], Groups::AsAssigned).unwrap();

        let pack = fs::read_to_string(out.join("hunt-packs/group-1.md")).unwrap();
        assert!(pack.contains("never a Finding"), "{pack}");
        assert!(pack.contains("src/a.js:1 runs text as code"), "{pack}");
        assert!(!pack.contains("src/b.js:1"), "{pack}");
        assert_eq!(fs::read_to_string(out.join("hunt-packs/marks.json")).unwrap(), r#"{"left_out":0,"marked":2}"#);
        let _ = fs::remove_dir_all(&root);
    }
}
