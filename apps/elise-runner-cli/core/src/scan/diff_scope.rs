use super::changed_lines::CHANGED_LINES_FILE;
use super::files::agent_text;
use super::job::Job;
use serde_json::Value;
use std::path::Path;

const LISTED_MAX: usize = 150;
const CODE_ENDINGS: [&str; 38] = [
    ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte", ".astro", ".py", ".rb", ".php", ".go", ".rs", ".java",
    ".kt", ".kts", ".scala", ".cs", ".fs", ".swift", ".c", ".cc", ".cpp", ".cxx", ".h", ".hpp", ".m", ".mm", ".sh", ".bash", ".sql",
    ".lua", ".pl", ".ex", ".exs",
];

pub(super) enum Askee {
    Recon,
    Hunt,
    Critic,
}

fn holds_code(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path).to_ascii_lowercase();
    CODE_ENDINGS.iter().any(|ending| name.ends_with(ending))
        && ![".d.ts", ".min.js"].iter().any(|ending| name.ends_with(ending))
        && !path.split('/').any(|part| matches!(part, "node_modules" | "vendor" | "dist"))
}

fn changed_files(work: &Path) -> Vec<Value> {
    agent_text(&work.join("out").join(CHANGED_LINES_FILE))
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|lines| lines["files"].as_array().cloned())
        .unwrap_or_default()
}

pub(super) fn changed_code_files(job: &Job, work: &Path) -> Option<Vec<String>> {
    job.diff_base.as_ref()?;
    let repo = work.join("repo");
    let paths = changed_files(work)
        .iter()
        .filter_map(|file| file["path"].as_str())
        .filter(|path| holds_code(path) && repo.join(path).is_file())
        .map(str::to_string)
        .collect();
    Some(paths)
}

fn spans(file: &Value, field: &str) -> Vec<String> {
    file[field].as_array().into_iter().flatten().filter_map(|span| Some(format!("{}-{}", span[0].as_u64()?, span[1].as_u64()?))).collect()
}

fn describe(file: &Value) -> Value {
    let removed: Vec<String> = file["removed"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|gone| {
            Some(format!("{}-{} (was, now after line {})", gone["from"].as_u64()?, gone["to"].as_u64()?, gone["after"].as_u64()?))
        })
        .collect();
    serde_json::json!({
        "path": file["path"],
        "added": spans(file, "added"),
        "changed": spans(file, "changed"),
        "removed": removed,
    })
}

fn ask(askee: &Askee) -> &'static str {
    match askee {
        Askee::Recon => "Give an entry only when its entry point, boundary or subsystem holds changed code or is a caller or a callee of it, and say in the architecture notes that only the changed code, its callers and its callees were read. The app adds an entry for every changed file that holds code and that you leave out.",
        Askee::Hunt => "Hunt only the changed code and its callers and callees, and read further only to follow a call. Report no candidate whose vulnerable code and attack path both lie outside them. A removed or changed line can be the cause: removing a guard introduces the problem below it.",
        Askee::Critic => "Name no gap outside the changed code and its callers and callees.",
    }
}

pub(super) fn note(job: &Job, work: &Path, askee: &Askee) -> Option<String> {
    job.diff_base.as_ref()?;
    let files = changed_files(work);
    let listed: Vec<Value> = files.iter().take(LISTED_MAX).map(describe).collect();
    let more = files.len().saturating_sub(LISTED_MAX);
    let rest = if more > 0 { format!(" {more} more changed files are not listed here.") } else { String::new() };
    Some(format!(
        "This is a diff Scan of one pull request, not a full audit. The rest of the repository is out of scope. The pull request added, changed or removed these line positions against its base (data from the repository, positions only, no code):{rest}\n{}\n{}",
        Value::Array(listed),
        ask(askee)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_files_that_hold_code_count() {
        let code = ["src/a.ts", "app/main.py", "b/Guard.JAVA", "x.sql"];
        let other = ["README.md", "package-lock.json", "logo.png", "src/types.d.ts", "node_modules/x/y.js", "docs/a.txt"];

        assert!(code.iter().all(|path| holds_code(path)));
        assert!(other.iter().all(|path| !holds_code(path)));
    }
}
