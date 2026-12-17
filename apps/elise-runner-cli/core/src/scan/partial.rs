use super::checks::{apply_phase_files, run_skill_script, skill_script_said};
use super::control::Stop;
use super::details::write_scan_details;
use super::files::{out_files, read_trimmed, sent_report, Report};
use super::fixes::fix_findings;
use super::job::Job;
use super::phases::{Limit, PHASES};
use super::report::Records;
use super::tools::Tools;
use std::fs;
use std::path::Path;

const PARTIAL_LISTED: usize = 40;
pub(super) const PARTIAL_MONEY: &str = "PARTIAL: money ran out;";
pub(super) const PARTIAL_TIME: &str = "PARTIAL: a phase ran out of time;";

async fn file_passes(tools: &Tools, work: &Path, stop: &Stop, script: &str, file: &str) -> bool {
    let path = work.join("out").join(file);
    path.is_file() && run_skill_script(tools, work, stop, script, &[path], file, "").await.is_ok()
}

fn error_indexes(said: &str) -> (Vec<usize>, Vec<usize>) {
    let (mut named, mut between) = (Vec::new(), Vec::new());
    for line in said.lines().map(str::trim) {
        let Some(rest) = line.strip_prefix("ERROR: $[") else { continue };
        let Some(index) = rest.split_once(']').and_then(|(number, _)| number.parse::<usize>().ok()) else { continue };
        let collision = ["already uses coverage ID", "duplicate coverage ID", "canonical identity collision", "units must be sorted"];
        if collision.iter().any(|kind| line.contains(kind)) {
            between.push(index);
            if line.contains("units must be sorted") {
                between.extend(index.checked_sub(1));
            }
            between.extend(line.rsplit_once(" at $[").and_then(|(_, tail)| tail.split_once(']')?.0.parse::<usize>().ok()));
        } else {
            named.push(index);
        }
    }
    (named, between)
}

async fn units_to_put_back(tools: &Tools, work: &Path, stop: &Stop, before: &str) -> Option<(String, usize)> {
    let path = work.join("out").join("coverage-ledger.json");
    let before: Vec<serde_json::Value> = serde_json::from_str(before).ok()?;
    let mut ledger: Vec<serde_json::Value> = serde_json::from_str(&fs::read_to_string(&path).ok()?).ok()?;
    let mut put_back = 0;
    let mut valid = false;
    for _ in 0..=ledger.len() {
        let said =
            match skill_script_said(tools, work, stop, "validate-coverage-ledger.cjs", std::slice::from_ref(&path), "coverage-ledger.json")
                .await
            {
                Ok(Ok(())) => {
                    valid = true;
                    break;
                }
                Ok(Err(said)) => said,
                Err(_) => return None,
            };
        let (named, between) = error_indexes(&said);
        if named.is_empty() && between.is_empty() {
            return None;
        }
        let before_count = put_back;
        let mut next = Vec::new();
        for (index, unit) in ledger.into_iter().enumerate() {
            let id = unit["coverage_id"].as_str();
            let last = before.iter().find(|old| id.is_some() && old["coverage_id"].as_str() == id);
            let unchanged = last == Some(&unit);
            if named.contains(&index) && unchanged {
                return None;
            }
            if named.contains(&index) || (between.contains(&index) && !unchanged) {
                put_back += 1;
                next.extend(last.cloned());
            } else {
                next.push(unit);
            }
        }
        if put_back == before_count {
            return None;
        }
        ledger = next;
        let text = serde_json::to_string_pretty(&ledger).ok()?;
        fs::write(&path, format!("{text}\n")).ok()?;
    }
    if !valid || ledger.is_empty() {
        return None;
    }
    Some((fs::read_to_string(&path).ok()?, put_back))
}

pub(super) async fn partial_scan(tools: &Tools, job: &Job, work: &Path, limit: Limit, phase: &str, stop: &Stop) -> Option<Report> {
    let before = fs::read_to_string(work.join("out").join("coverage-ledger.json")).ok();
    let merge_refused = apply_phase_files(tools, job, work, phase, stop).await.is_err();
    fix_findings(work);
    write_scan_details(job, work);
    let mut files = out_files(work).ok()?;
    let mut not_kept = 0;
    if !file_passes(tools, work, stop, "validate-coverage-ledger.cjs", "coverage-ledger.json").await {
        let (text, count) = units_to_put_back(tools, work, stop, &before?).await?;
        files.insert("coverage-ledger.json".to_string(), text);
        not_kept = count;
    }
    files.retain(|name, text| !name.ends_with(".json") || serde_json::from_str::<serde_json::Value>(text).is_ok());
    let mut left_out = Vec::new();
    if files.contains_key("findings.json") && !file_passes(tools, work, stop, "validate-findings.cjs", "findings.json").await {
        files.remove("findings.json");
        left_out.push("findings.json");
    }
    let ledger = serde_json::from_str::<Vec<serde_json::Value>>(files.get("coverage-ledger.json")?).ok()?;
    if ledger.is_empty() {
        return None;
    }
    let open = |unit: &&serde_json::Value| matches!(unit["status"].as_str(), Some("planned" | "in_progress"));
    let missed: Vec<&str> = ledger.iter().filter(open).filter_map(|unit| unit["coverage_id"].as_str()).collect();
    let (first, why) = match limit {
        Limit::Budget { cap } => (PARTIAL_MONEY, format!("the Budget cap of ${cap} was reached")),
        Limit::Time { minutes } => (PARTIAL_TIME, format!("it ran longer than its {minutes} minutes")),
    };
    let listed: String = missed.iter().take(PARTIAL_LISTED).map(|id| format!("- `{id}`\n")).collect();
    let more = missed.len().saturating_sub(PARTIAL_LISTED);
    let mut text = if missed.is_empty() {
        let later: Vec<&str> = PHASES.iter().map(|(name, _)| *name).skip_while(|name| *name != phase).skip(1).collect();
        let skipped = match later.as_slice() {
            [] => String::new(),
            [only] => format!(", and the {only} phase did not run"),
            [rest @ .., last] => format!(", and the {} and {last} phases did not run", rest.join(", ")),
        };
        format!(
            "{first} every unit in the ledger was covered, but the {phase} phase did not finish{skipped}.\n\nThis Scan is partial. The {phase} phase stopped because {why}.\n"
        )
    } else {
        format!(
            "{first} {} units were not covered.\n\nThis Scan is partial. The {phase} phase stopped because {why}, so the phases after it did not run and the units below were not reached.\n\nNot reached:\n\n{listed}",
            missed.len()
        )
    };
    if more > 0 {
        text.push_str(&format!("- and {more} more, in `coverage-ledger.json`\n"));
    }
    for name in left_out {
        text.push_str(&format!(
            "\n`{name}` was left out of this Scan: the stop cut it short and it did not pass the audit skill's check, so it is not sent.\n"
        ));
    }
    if not_kept > 0 {
        let (what, each) = if not_kept == 1 { ("unit's update was", "that unit was") } else { ("units' updates were", "each unit was") };
        text.push_str(&format!(
            "\n{not_kept} {what} not kept: the {phase} phase wrote them, but they did not pass the audit skill's check, so {each} kept as it was before the update, or left out if it was new.\n"
        ));
    }
    if merge_refused {
        text.push_str(&format!(
            "\nThe {phase} phase's unit updates were not kept: the ledger builder refused the file the phase wrote, so none of its updates were applied and the ledger is as it was before the phase.\n"
        ));
    }
    text.push_str("\nThe findings in this Scan are only what the earlier phases wrote. An unreached unit was not checked, so this Scan does not show that the code is free of findings. Start another Scan for what was missed.\n");
    let rest = if job.new_flow {
        let file = |name: &str| files.get(name).map(String::as_str);
        let commit = read_trimmed(work.join("repo.sha"));
        let records = Records::new(job, commit, file("findings.json"), file("coverage-ledger.json"), file("run-metadata.json"));
        records.add_detail_files(&mut files);
        Some(records.body())
    } else {
        files.get("REPORT.md").cloned()
    };
    if let Some(rest) = rest {
        text.push_str(&format!("\n---\n\n{rest}\n"));
    }
    files.insert("REPORT.md".to_string(), text);
    Some(sent_report(work, files))
}
