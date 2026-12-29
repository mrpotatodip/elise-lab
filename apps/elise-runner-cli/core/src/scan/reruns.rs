use super::agent::Access;
use super::checks::{check_after, ledger_values, run_skill_script, take_rejected, CheckFailure, Rejection};
use super::control::{Event, OnEvent};
use super::phases::{access_of, phase_run, Halt, ScanPlace, REHUNT, REPAIR, REPAIR_MINUTES, REVERIFY, VALIDATED_AFTER};
use super::runner_phase::short;
use super::spend::{budget_for, money, phase_cap_message, settle_told, Spent};
use std::fs;
use std::path::Path;
use std::time::Duration;

const UNVERIFIED_REASON: &str = "No agent other than the unit's owner checked this candidate, and no money was left to check it again.";

const DEFERRED_REASON: &str =
    "The hunter's result for this unit was not in a shape the ledger accepts, and the second hunt run did not fix it or had no money left.";

// -----
// The validators failed on what the check Phase left. The agent gets one more run, short, on a prompt
// this app builds from the validator's own words: fix what is named, in the files named, and stop.
// It runs like any Phase (the same permissions, what is left of the pool as its budget, its own
// log) and its usage joins the sum. A pool with nothing left starts no run and ends the Scan with
// the cap error. Any other way this goes wrong, the run failing or the validators failing again,
// ends the Scan as a failed validation did before: with the check Phase's error. One repair at most.
// -----
pub(super) async fn repair(
    place: ScanPlace<'_>,
    spent: &mut Spent,
    minute: Duration,
    phase: &str,
    error: &str,
    on_event: OnEvent<'_>,
) -> Result<(), String> {
    let ScanPlace { tools, job, work, stop, .. } = place;
    let failed = format!("The {phase} phase left files that did not pass the check. {error}");
    if spent.repaired {
        return Err(format!("{failed} The Scan's one repair run was already used."));
    }
    let cap = budget_for(job);
    let left = money(cap - spent.used());
    if left <= 0.0 {
        return Err(phase_cap_message(REPAIR, cap));
    }
    spent.repaired = true;
    on_event(Event::RepairStarted);
    let limit = minute * (REPAIR_MINUTES as u32);
    let repair_access = Access::EditWork { sub_agents: false };
    let run = phase_run(place, repair_access, &repair_prompt(error), left, REPAIR, limit)
        .await
        .map_err(|why| format!("{failed} The repair run did not start: {why}"))?;
    settle_told(&place, run, spent, REPAIR, phase, cap, on_event)
        .map_err(|halt| format!("{failed} The repair run did not fix it: {}", halt.message()))?;
    check_after(tools, job, work, phase, stop, true).await.map_err(|again| {
        format!("The {phase} phase left files that did not pass the check, and a repair run did not fix them. {}", again.message())
    })
}

// The repair run's whole prompt: no skill, no earlier files to read, only what the validator said.
// It names the file to fix: a repair run given only the validator's words once edited another one.
pub(super) fn repair_prompt(error: &str) -> String {
    let files: Vec<String> = ["coverage-ledger.json", "findings.json"]
        .into_iter()
        .filter(|file| error.contains(file))
        .map(|file| format!("./out/{file}"))
        .collect();
    let target =
        if files.is_empty() { "the file or files it names, in ./out".to_string() } else { format!("only {}", files.join(" and ")) };
    format!("A check of the files you wrote in ./out failed. Fix only the errors it names, in {target}: open that file, change the entries the errors name until they follow the rule the check states, and save it. Change nothing else, do not start any other work, and do not run the check or any node command: the app that started you runs it again when you stop. The check said: {}", error.split_whitespace().collect::<Vec<_>>().join(" "))
}

pub(super) async fn verify_again(
    place: ScanPlace<'_>,
    spent: &mut Spent,
    minute: Duration,
    minutes: u64,
    prompt: &str,
    on_event: OnEvent<'_>,
) -> Result<(), Halt> {
    let ScanPlace { tools, job, work, stop, .. } = place;
    let rejected = take_rejected(work);
    let mut ids: Vec<String> = rejected.iter().map(|rejection| rejection.id.clone()).collect();
    let lacking = crate::ledger::candidates_without_independent_check(&ledger_values(work));
    for id in &lacking {
        if !ids.contains(id) {
            ids.push(id.clone());
        }
    }
    if ids.is_empty() {
        return Ok(());
    }
    let cap = budget_for(job);
    let left = money(cap - spent.used());
    if left > 0.0 {
        let again = format!("{prompt} {}{}", crate::ledger::verify_note(&ids), reasons_note(&rejected));
        on_event(Event::PhaseStarted { phase: REVERIFY.to_string() });
        let access = access_of(VALIDATED_AFTER);
        let run = phase_run(place, access, &again, left, REVERIFY, minute * (minutes as u32)).await?;
        settle_told(&place, run, spent, REVERIFY, VALIDATED_AFTER, cap, on_event)?;
        match check_after(tools, job, work, VALIDATED_AFTER, stop, false).await {
            Ok(()) => {}
            Err(CheckFailure::Content(error)) => repair(place, spent, minute, VALIDATED_AFTER, &error, on_event).await?,
            Err(CheckFailure::Environment(error)) => return Err(error.into()),
        }
        take_rejected(work);
        return Ok(());
    }
    let mut ledger = ledger_values(work);
    if crate::ledger::defer_candidates(&mut ledger, &lacking, UNVERIFIED_REASON) == 0 {
        return Ok(());
    }
    if let Ok(text) = serde_json::to_string_pretty(&ledger) {
        let _ = fs::write(work.join("out").join("coverage-ledger.json"), format!("{text}\n"));
    }
    let path = work.join("out").join("coverage-ledger.json");
    let failed = "coverage-ledger.json did not pass the audit skill's own check (validate-coverage-ledger.cjs) after units were deferred";
    run_skill_script(tools, work, stop, "validate-coverage-ledger.cjs", std::slice::from_ref(&path), "coverage-ledger.json", failed)
        .await
        .map_err(|failure| Halt::from(failure.message()))
}

fn reasons_note(rejected: &[Rejection]) -> String {
    let reasons: Vec<String> =
        rejected.iter().filter_map(|rejection| Some(format!("{}: {}", rejection.id, short(rejection.message.as_deref()?)))).collect();
    if reasons.is_empty() {
        return String::new();
    }
    format!(" Why the last update for each was refused: {}", reasons.join(" | "))
}

fn rehunt_note(rejected: &[Rejection]) -> String {
    let ids: Vec<&str> = rejected.iter().map(|rejection| rejection.id.as_str()).collect();
    format!("This is a second run of the hunt, for these units only: {}. The first run's results for them could not be merged into the ledger. Hunt only these units. In ledger-updates.json write only them, and write each entry of local_checks as an object with agent_id, reviewed_paths (an array of repo paths) and method (\"source\" or \"local\"), as the skill describes.{}", ids.join(", "), reasons_note(rejected))
}

fn defer_units(work: &Path, ids: &[String]) {
    let path = work.join("out").join("coverage-ledger.json");
    let Some(mut ledger) = fs::read_to_string(&path).ok().and_then(|text| serde_json::from_str::<Vec<serde_json::Value>>(&text).ok())
    else {
        return;
    };
    crate::ledger::defer_planned(&mut ledger, ids, DEFERRED_REASON);
    if let Ok(text) = serde_json::to_string_pretty(&ledger) {
        let _ = fs::write(&path, format!("{text}\n"));
    }
}

pub(super) async fn hunt_again(
    place: ScanPlace<'_>,
    spent: &mut Spent,
    minute: Duration,
    minutes: u64,
    prompt: &str,
    on_event: OnEvent<'_>,
) -> Result<(), Halt> {
    let ScanPlace { tools, job, work, stop, .. } = place;
    let rejected = take_rejected(work);
    if rejected.is_empty() {
        return Ok(());
    }
    let ids: Vec<String> = rejected.iter().map(|rejection| rejection.id.clone()).collect();
    let cap = budget_for(job);
    let left = money(cap - spent.used());
    if left > 0.0 {
        let again = format!("{prompt} {}", rehunt_note(&rejected));
        on_event(Event::PhaseStarted { phase: REHUNT.to_string() });
        let run = phase_run(place, access_of("hunt"), &again, left, REHUNT, minute * (minutes as u32)).await?;
        settle_told(&place, run, spent, REHUNT, "hunt", cap, on_event)?;
        match check_after(tools, job, work, "hunt", stop, false).await {
            Ok(()) => {}
            Err(CheckFailure::Content(error)) => repair(place, spent, minute, "hunt", &error, on_event).await?,
            Err(CheckFailure::Environment(error)) => return Err(error.into()),
        }
        take_rejected(work);
    }
    defer_units(work, &ids);
    let ledger = work.join("out").join("coverage-ledger.json");
    let failed = "coverage-ledger.json did not pass the audit skill's own check (validate-coverage-ledger.cjs) after units were deferred";
    run_skill_script(tools, work, stop, "validate-coverage-ledger.cjs", std::slice::from_ref(&ledger), "coverage-ledger.json", failed)
        .await
        .map_err(|failure| Halt::from(failure.message()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_rerun_notes_tell_the_agent_why_its_update_was_refused() {
        let rejected = [Rejection { id: "u1".to_string(), message: Some("block X is not a heading".to_string()) }];

        assert!(rehunt_note(&rejected).contains("u1: block X is not a heading"));
        assert!(reasons_note(&rejected).contains("u1: block X is not a heading"));
        assert_eq!(reasons_note(&[Rejection { id: "u2".to_string(), message: None }]), "");
    }
}
