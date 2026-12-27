use crate::code_marks::{find_marks, holds_test_or_built_code};
use crate::repo_files::{list_files, RepoFile};
use crate::repo_index::in_scope;
use crate::routes::list_routes;
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

const PART_BYTES: usize = 120_000;
const MOST_PARTS: usize = 4;
const FILE_BYTES: u64 = 100_000;
const LINE_CHARS: usize = 2000;
const NOT_READ: [&str; 5] = ["package-lock.json", "pnpm-lock.yaml", "npm-shrinkwrap.json", "composer.lock", "go.sum"];
const NOT_READ_ENDINGS: [&str; 7] = [".md", ".mdx", ".lock", ".svg", ".csv", ".snap", ".map"];

#[derive(Default)]
pub(super) struct LeadCode {
    pub(super) parts: Vec<String>,
    pub(super) left_out: Vec<String>,
}

#[derive(Default)]
struct Part {
    bytes: usize,
    files: Vec<(String, String)>,
}

fn is_read(file: &RepoFile) -> bool {
    let name = file.path.rsplit('/').next().unwrap_or(&file.path);
    file.lines.is_some_and(|lines| lines > 0)
        && file.bytes <= FILE_BYTES
        && !holds_test_or_built_code(&file.path)
        && !file.path.split('/').any(|part| part == "vendor")
        && !NOT_READ.contains(&name)
        && !NOT_READ_ENDINGS.iter().any(|ending| name.ends_with(ending))
}

pub(super) fn numbered(text: &str) -> String {
    text.lines().enumerate().map(|(at, line)| format!("{} {line}\n", at + 1)).collect()
}

fn riskiest_first(repo: &Path, scope: &[String]) -> std::io::Result<Vec<String>> {
    let files: Vec<RepoFile> =
        list_files(repo)?.files.into_iter().filter(|file| is_read(file) && (scope.is_empty() || in_scope(&file.path, scope))).collect();
    let marks = find_marks(repo, &files).marks;
    let routed: BTreeSet<String> = list_routes(repo, scope)?.into_iter().map(|route| route.file).collect();
    let marked = |path: &str| marks.iter().filter(|mark| mark.file == path).count();
    let mut ranked: Vec<(usize, bool, String)> =
        files.into_iter().map(|file| (marked(&file.path), routed.contains(&file.path), file.path)).collect();
    ranked.sort_by(|a, b| (b.0, b.1).cmp(&(a.0, a.1)).then_with(|| a.2.cmp(&b.2)));
    Ok(ranked.into_iter().map(|(_, _, path)| path).collect())
}

pub(super) fn lead_code(repo: &Path, scope: &[String]) -> std::io::Result<LeadCode> {
    let mut parts: Vec<Part> = Vec::new();
    let mut left_out = Vec::new();
    for path in riskiest_first(repo, scope)? {
        let text = fs::read_to_string(repo.join(&path)).ok().filter(|text| text.lines().all(|line| line.chars().count() <= LINE_CHARS));
        let Some(text) = text.map(|text| format!("## {path}\n{}\n", numbered(&text))) else {
            left_out.push(path);
            continue;
        };
        let room = parts.iter().position(|part| part.bytes + text.len() <= PART_BYTES);
        let at = match room {
            Some(at) => at,
            None if parts.len() < MOST_PARTS && text.len() <= PART_BYTES => {
                parts.push(Part::default());
                parts.len() - 1
            }
            None => {
                left_out.push(path);
                continue;
            }
        };
        parts[at].bytes += text.len();
        parts[at].files.push((path, text));
    }
    let joined = |mut part: Part| {
        part.files.sort();
        part.files.into_iter().map(|(_, text)| text).collect()
    };
    Ok(LeadCode { parts: parts.into_iter().map(joined).collect(), left_out })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marked_files_are_read_first_and_what_does_not_fit_is_named() {
        let folder = std::env::temp_dir().join(format!("elise-lead-code-{}", std::process::id()));
        let repo = folder.join("repo");
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(repo.join("src")).unwrap();
        let filler = "const x = 1; // padding padding padding\n".repeat(1300);
        for n in 0..9 {
            fs::write(repo.join(format!("src/a{n}.js")), &filler).unwrap();
        }
        fs::write(repo.join("src/z.js"), format!("eval(input);\n{filler}")).unwrap();
        fs::write(repo.join("src/z.test.js"), "eval(input);\n").unwrap();
        fs::write(repo.join("src/small.js"), "const small = 1;\n").unwrap();
        fs::write(repo.join("README.md"), "# hello\n").unwrap();

        let code = lead_code(&repo, &[]).unwrap();
        let _ = fs::remove_dir_all(&folder);

        assert_eq!(code.parts.len(), MOST_PARTS);
        assert!(code.parts.iter().all(|part| part.len() <= PART_BYTES));
        let all = code.parts.concat();
        assert!(all.contains("## src/z.js\n1 eval(input);") && all.contains("## src/small.js"), "a small file fills the room that is left");
        assert!(!all.contains("z.test.js") && !all.contains("README.md"));
        assert_eq!(code.left_out, ["src/a7.js", "src/a8.js"]);
    }
}
