use crate::commands::fail;
use crate::Exit;
use elise_runner_core::local_work::{self, LocalWork, Unpushed};

const NAMED_FILES: usize = 5;

fn missing(work: &LocalWork) -> Vec<String> {
    let mut lines = Vec::new();
    match &work.unpushed {
        Some(Unpushed::Branch(branch)) => lines.push(format!("Branch `{branch}` is not on origin.")),
        Some(Unpushed::Commits { branch, count }) => {
            let place = branch.as_ref().map(|branch| format!("on `{branch}`")).unwrap_or_else(|| "here".to_string());
            let (noun, verb) = if *count == 1 { ("commit", "is") } else { ("commits", "are") };
            lines.push(format!("{count} {noun} {place} {verb} not pushed."));
        }
        None => {}
    }
    if !work.changed.is_empty() {
        let named = work.changed.iter().take(NAMED_FILES).cloned().collect::<Vec<_>>().join(", ");
        let more = work.changed.len().saturating_sub(NAMED_FILES);
        let rest = if more > 0 { format!(" and {more} more") } else { String::new() };
        lines.push(format!("Changes that are not committed: {named}{rest}"));
    }
    lines
}

pub fn check(branch: Option<&str>, require_pushed: bool, json: bool) -> Result<(), Exit> {
    let Some(work) = std::env::current_dir().ok().and_then(|here| local_work::look(&here, branch)) else {
        let unknown = "elise could not check this checkout for work that is not pushed.";
        if !require_pushed {
            eprintln!("Warning: {unknown}");
            return Ok(());
        }
        let message = format!("Nothing was started. {unknown} Check that `git status` works here.");
        return Err(fail(json, Exit::Error, "pushed_check_failed", &message, "git status"));
    };
    let lines = missing(&work);
    if work.untracked {
        eprintln!("Untracked files are not part of a Scan.");
    }
    if lines.is_empty() {
        return Ok(());
    }
    let listed = lines.join("\n  ");
    if !require_pushed {
        eprintln!("Warning: a Scan reads what is on origin, so it will miss this:\n  {listed}");
        return Ok(());
    }
    let message = format!(
        "Nothing was started. A Scan reads what is on origin, so it would miss this:\n  {listed}\nCommit and push it, then try again. To scan without it, leave out `--require-pushed`."
    );
    let next = if work.changed.is_empty() { "git push" } else { "git commit" };
    Err(fail(json, Exit::Error, "work_not_pushed", &message, next))
}
