use super::files::agent_text;
use super::job::{Job, Profile};
use super::skill_text::{between, companion_list, core_principles, part, read_file, without_more_blocks, RUNNER_RULES};
use crate::repo_index::REPO_INDEX_FILE;
use crate::routes::ROUTE_LIST_FILE;
use serde_json::Value;
use std::path::Path;

pub(super) const RECON_ANSWER: &str = r#"{"type":"object","properties":{"architecture":{"type":"string"},"entries":{"type":"array","items":{"type":"object"}},"routes_left_out":{"type":"array","items":{"type":"object"}}},"required":["architecture","entries"]}"#;

const INCLUDED_MAX: usize = 250_000;

const ANSWER_SHAPE: &str = r#"Your answer has these fields:
- "architecture": the text of architecture.md, as the Architecture summary above asks.
- "entries": one entry for each entry point, with its trust boundary and its subsystem: {"surface":"<repo path>#<route or message>","boundary":"<repo path>#<the control that guards it>","subsystem":"<package path>","paths":["<repo-relative file or directory that exists>"],"classes":["Access control"],"companions":["FILE.md#class name"],"lifecycles":[]}. "classes" names the ordinary attack classes of ATTACK-CLASSES.md that apply to it (leave it out for <USUAL_CLASSES>). "companions" names the companion classes the boundary needs, from the list above. Write a directory path without a slash at the end.
The app builds the coverage ledger from the entries, one unit for each entry and class, so write no ledger and no file."#;

const ROUTE_ASK: &str = "The app listed the routes it found in the code, below. Give each of them an entry whose surface is that route's surface text, copied exactly, or, when you leave one out on purpose, name it in \"routes_left_out\", like {\"surface\":\"<the route's surface text>\",\"reason\":\"<why it needs no review>\"}. The app adds an entry for every other route in the list. The list covers only some frameworks, so map the other entry points as you would without it.";

fn included(work: &Path, name: &str, lead: &str) -> Option<String> {
    let text = agent_text(&work.join("out").join(name))?;
    (text.len() <= INCLUDED_MAX).then(|| format!("{lead}\n{}", text.trim()))
}

fn previous_map(work: &Path) -> Option<String> {
    let text = agent_text(&work.join("out").join("previous-map.json"))?;
    let map = if text.len() <= INCLUDED_MAX {
        text
    } else {
        let parsed: Value = serde_json::from_str(&text).ok()?;
        parsed["architecture_md"].as_str().filter(|notes| notes.len() <= INCLUDED_MAX)?.to_string()
    };
    Some(format!(
        "The map of the last audit of this branch. Check each part of it against the code, keep what still holds, and fix or remove what no longer does. Copy no status from it:\n{}",
        map.trim()
    ))
}

pub(super) fn recon_prompt(skill: &Path, job: &Job, work: &Path, commit: &str) -> Result<String, String> {
    let (main, recon, classes) =
        (read_file(skill, "SKILL.md")?, read_file(skill, "RECONNAISSANCE.md")?, read_file(skill, "ATTACK-CLASSES.md")?);
    let profile = job.profile().name();
    let mut parts = vec![
        format!("You are the reconnaissance run of a security audit. Map what needs protecting in the target and return one structured answer.\nProfile: {profile}\nCommit: {commit}"),
        RUNNER_RULES.to_string(),
    ];
    if !job.scope_paths.is_empty() {
        parts.push(format!(
            "This audit covers only these folders: {}. Give an entry only when its entry point, boundary and subsystem are inside them, and say in the architecture notes that only they were read.",
            job.scope_paths.join(", ")
        ));
    }
    if profile == "deep" {
        parts
            .push("This is a deep run: give each entry its \"lifecycles\" (such as create, update, delete) where they matter.".to_string());
    }
    parts.push(core_principles(&main)?);
    parts.push(part(between(&recon, "### Phase 1:", "## Prior-run input"), "reconnaissance passes")?);
    parts.push(part(
        between(&recon, "## Architecture summary and companion selection", "## Deterministic coverage ledger"),
        "architecture summary rules",
    )?);
    parts.push(without_more_blocks(&classes));
    parts.push(format!("The companion files and when each applies:\n\n{}", companion_list(skill).join("\n\n")));
    parts.extend(included(
        work,
        REPO_INDEX_FILE,
        "Every file of the repository, with its size and lines (read this instead of listing folders):",
    ));
    parts.extend(included(work, ROUTE_LIST_FILE, ROUTE_ASK));
    parts.extend(previous_map(work));
    let usual = match job.profile() {
        Profile::Quick | Profile::Standard => "the usual five",
        Profile::Deep => "the usual six, which include Absent and uneven controls",
    };
    parts.push(ANSWER_SHAPE.replace("<USUAL_CLASSES>", usual));
    Ok(parts.join("\n\n"))
}
