use crate::support;

use support::{job_with_profile, Engine, Runner, CODE};

const LEDGER_RUN: [&str; 4] =
    ["phase=recon list=ok cost=1", "phase=hunt update=ok cost=1", "phase=check real=1 cost=1", "phase=report cost=1"];
const BAD_LIST_RUN: [&str; 4] = ["phase=recon list=bad cost=1", "phase=hunt cost=1", "phase=check real=1 cost=1", "phase=report cost=1"];

fn paired(engine: &Engine) -> Runner {
    let runner = Runner::new(engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner
}

const DIFF: &str = "diff --git a/src/guard.ts b/src/guard.ts
--- a/src/guard.ts
+++ b/src/guard.ts
@@ -9,0 +9,2 @@
+launchTheMissiles();
+andMore();
";

fn diff_job(scan_id: &str, phase_prompts: [&str; 4]) -> String {
    let mut job: serde_json::Value = serde_json::from_str(&job_with_profile(scan_id, "standard", phase_prompts)).unwrap();
    job["ref"] = "feature/login".into();
    job["diffBase"] = "main".into();
    job.to_string()
}

fn ledger_of(result: &serde_json::Value) -> Vec<serde_json::Value> {
    serde_json::from_str(result["files"]["coverage-ledger.json"].as_str().unwrap()).unwrap()
}

#[test]
fn a_short_list_becomes_a_ledger_the_real_validator_accepts() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    runner.stub_tools(&["claude", "real-node"]);
    engine.queue_job(job_with_profile("scan_l", "standard", ["phase=recon list=ok", "phase=hunt", "phase=check real=1", "phase=report"]));

    let output = runner.run(&["run", "--once"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let ledger = ledger_of(result);
    assert_eq!(ledger.len(), 3);
    assert!(ledger.iter().all(|unit| unit["subsystem"] == "packages/api" && unit.get("lifecycle").is_none()), "{ledger:?}");
    let paths = ledger.iter().flat_map(|unit| unit["starting_paths"].as_array().unwrap().clone());
    assert!(paths.into_iter().all(|path| !path.as_str().unwrap().ends_with('/')), "{ledger:?}");
}

#[test]
fn units_the_hunt_returns_are_merged_into_the_built_ledger() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    runner.stub_tools(&["claude", "real-node"]);
    engine.queue_job(job_with_profile("scan_m", "standard", LEDGER_RUN));

    let output = runner.run(&["run", "--once"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let ledger = ledger_of(&engine.results()[0].1);
    let covered: Vec<_> = ledger.iter().filter(|unit| unit["status"] == "covered").collect();
    assert_eq!(covered.len(), 1, "{ledger:?}");
    assert_eq!(covered[0]["agent_id"], "hunter-1");
    assert_eq!(ledger.iter().filter(|unit| unit["status"] == "planned").count(), 2);
}

#[test]
fn each_hunter_group_gets_a_hunt_pack_of_its_starting_files_and_the_packs_are_not_sent() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    runner.stub_tools(&["claude", "real-node"]);
    let hunt = "phase=hunt packs=1 cost=1";
    engine.queue_job(job_with_profile(
        "scan_p",
        "standard",
        ["phase=recon list=ok cost=1", hunt, "phase=check real=1 cost=1", "phase=report cost=1"],
    ));

    let output = runner.run(&["run", "--once"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let section = |name: &str| format!("## src/{name}.ts\n{}\n", format!("export const {name} = 1;\n").repeat(5));
    let seen = result["files"]["seen-group-1.md"].as_str().unwrap();
    assert!(seen.contains(&section("api")) && seen.contains(&section("upload")), "{seen}");
    assert!(result["files"].get("hunt-packs").is_none(), "{result}");
}

fn assignments_of(result: &serde_json::Value) -> Vec<serde_json::Value> {
    let file: serde_json::Value = serde_json::from_str(result["files"]["hunter-assignments.json"].as_str().unwrap()).unwrap();
    file["groups"].as_array().unwrap().clone()
}

fn ids_of(group: &serde_json::Value) -> Vec<String> {
    group["coverage_ids"].as_array().unwrap().iter().map(|id| id.as_str().unwrap().to_string()).collect()
}

#[test]
fn a_small_ledger_is_one_group_holding_every_planned_unit_once() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    runner.stub_tools(&["claude", "real-node"]);
    engine.queue_job(job_with_profile("scan_a", "standard", LEDGER_RUN));

    let output = runner.run(&["run", "--once"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let groups = assignments_of(result);
    assert_eq!(groups.len(), 1, "two small routes, one hunter: {groups:?}");
    let mut assigned: Vec<String> = groups.iter().flat_map(ids_of).collect();
    assigned.sort();
    let mut all: Vec<String> = ledger_of(result).iter().map(|unit| unit["coverage_id"].as_str().unwrap().to_string()).collect();
    all.sort();
    assert_eq!(assigned, all);
}

#[test]
fn a_full_scan_gives_a_hunter_whole_places_up_to_fifteen_units_and_never_part_of_one() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    runner.stub_tools(&["claude", "real-node"]);
    engine.queue_job(job_with_profile(
        "scan_b",
        "standard",
        ["phase=recon list=big cost=1", "phase=hunt cost=1", "phase=check real=1 cost=1", "phase=report cost=1"],
    ));

    let output = runner.run(&["run", "--once"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let ledger = ledger_of(result);
    assert_eq!(ledger.len(), 250);
    let groups = assignments_of(result);
    let sizes: Vec<usize> = groups.iter().map(|group| ids_of(group).len()).collect();
    assert_eq!(sizes, [[15].repeat(16), vec![10]].concat(), "three places of five units to a hunter");
    let surface_of = |id: &str| ledger.iter().find(|unit| unit["coverage_id"] == id).unwrap()["surface"].as_str().unwrap().to_string();
    let mut places_seen = std::collections::BTreeSet::new();
    for group in &groups {
        let surfaces: std::collections::BTreeSet<String> = ids_of(group).iter().map(|id| surface_of(id)).collect();
        for surface in surfaces {
            assert!(places_seen.insert(surface.clone()), "{surface} is in two hunters");
            let in_group = ids_of(group).iter().filter(|id| surface_of(id) == surface).count();
            assert_eq!(in_group, 5, "all attack classes of {surface} with one hunter");
        }
    }
    let mut assigned: Vec<String> = groups.iter().flat_map(ids_of).collect();
    assigned.sort();
    let mut all: Vec<String> = ledger.iter().map(|unit| unit["coverage_id"].as_str().unwrap().to_string()).collect();
    all.sort();
    assert_eq!(assigned, all, "every unit once");
}

#[test]
fn a_place_of_more_than_fifteen_units_is_split_evenly_and_stays_one_place() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    runner.stub_tools(&["claude", "real-node"]);
    engine.queue_job(job_with_profile(
        "scan_w",
        "standard",
        ["phase=recon list=wide cost=1", "phase=hunt cost=1", "phase=check real=1 cost=1", "phase=report cost=1"],
    ));

    let output = runner.run(&["run", "--once"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(ledger_of(result).len(), 20);
    let sizes: Vec<usize> = assignments_of(result).iter().map(|group| ids_of(group).len()).collect();
    assert_eq!(sizes, [10, 10]);
}

#[test]
fn a_large_ledger_of_a_diff_scan_is_split_into_even_groups_a_multiple_of_the_hunters_at_once_with_subsystems_kept_together() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.script_diff(DIFF);
    engine.queue_job(diff_job(
        "scan_b",
        ["phase=recon list=big cost=1", "phase=hunt cost=1", "phase=check real=1 cost=1", "phase=report cost=1"],
    ));

    let output = runner.run(&["run", "--once"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let ledger = ledger_of(result);
    assert_eq!(ledger.len(), 250);
    let groups = assignments_of(result);
    assert_eq!(groups.len() % 6, 0, "{}", groups.len());
    let sizes: Vec<usize> = groups.iter().map(|group| ids_of(group).len()).collect();
    assert!(sizes.iter().max().unwrap() - sizes.iter().min().unwrap() <= 1, "{sizes:?}");
    assert!(sizes.iter().all(|size| (10..=20).contains(size)), "{sizes:?}");
    let mut assigned: Vec<String> = groups.iter().flat_map(ids_of).collect();
    assigned.sort();
    let mut all: Vec<String> = ledger.iter().map(|unit| unit["coverage_id"].as_str().unwrap().to_string()).collect();
    all.sort();
    assert_eq!(assigned, all, "every unit once");
    let subsystem_of = |id: &str| ledger.iter().find(|unit| unit["coverage_id"] == id).unwrap()["subsystem"].as_str().unwrap().to_string();
    for group in &groups {
        let subsystems: std::collections::BTreeSet<String> = ids_of(group).iter().map(|id| subsystem_of(id)).collect();
        assert!(subsystems.len() <= 2, "a group spans at most two subsystems: {subsystems:?}");
    }
}

#[test]
fn the_group_count_rounds_up_to_the_hunters_at_once_unless_that_leaves_groups_under_half_the_target_size() {
    for (units, groups) in [(43, 3), (44, 3), (45, 6)] {
        let engine = Engine::start();
        let mut runner = paired(&engine);
        let stubs = runner.stub_tools(&["claude", "real-node"]);
        stubs.script_diff(DIFF);
        let recon = format!("phase=recon list=units{units} cost=1");
        engine.queue_job(diff_job("scan_h", [&recon, "phase=hunt cost=1", "phase=check real=1 cost=1", "phase=report cost=1"]));

        let output = runner.run(&["run", "--once"], "");

        assert_eq!(output.code, 0, "{units}: {}{}", output.stdout, output.stderr);
        let (_, result) = &engine.results()[0];
        assert_eq!(result["state"], "succeeded", "{units}: {result}");
        assert_eq!(ledger_of(result).len(), units, "{units}");
        assert_eq!(assignments_of(result).len(), groups, "{units} units");
    }
}

#[test]
fn the_same_ledger_always_gives_the_same_assignments() {
    let mut files = Vec::new();
    for scan_id in ["scan_c1", "scan_c2"] {
        let engine = Engine::start();
        let mut runner = paired(&engine);
        runner.stub_tools(&["claude", "real-node"]);
        engine.queue_job(job_with_profile(
            scan_id,
            "standard",
            ["phase=recon list=big cost=1", "phase=hunt cost=1", "phase=check real=1 cost=1", "phase=report cost=1"],
        ));
        let output = runner.run(&["run", "--once"], "");
        assert_eq!(output.code, 0, "{scan_id}: {}{}", output.stdout, output.stderr);
        let (_, result) = &engine.results()[0];
        assert_eq!(result["state"], "succeeded", "{scan_id}: {result}");
        let file = result["files"]["hunter-assignments.json"].as_str().expect("the assignments file is a string");
        let parsed: serde_json::Value = serde_json::from_str(file).unwrap();
        assert!(!parsed["groups"].as_array().expect("groups is an array").is_empty(), "{scan_id}");
        files.push(file.to_string());
    }

    assert_eq!(files[0], files[1]);
}

#[test]
fn a_bad_short_list_goes_to_the_one_repair_run_in_the_validators_words() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    engine.queue_job(job_with_profile("scan_r", "standard", BAD_LIST_RUN));

    let output = runner.run(&["run", "--once"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    assert!(output.stdout.contains("the repair run started"), "{}", output.stdout);
    let said = stubs.repair_prompt();
    assert!(said.contains("recon-list.json") && said.contains("entries[1].paths[0]"), "{said}");
    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(ledger_of(result).len(), 3);
    assert_eq!(agent_runs(result), [("recon", 2), ("hunt", 1), ("check", 1), ("report", 1)]);
}

fn agent_runs(result: &serde_json::Value) -> Vec<(&str, usize)> {
    let phases = result["usage"].as_array().unwrap_or_else(|| panic!("{result}"));
    phases.iter().map(|phase| (phase["phase"].as_str().unwrap(), phase["agentRuns"].as_array().unwrap().len())).collect()
}

fn run_with_hunt(scan_id: &str, hunt: &str) -> (Engine, Runner, support::Stubs) {
    run_with_hunt_and_check(scan_id, hunt, "")
}

fn run_with_hunt_and_check(scan_id: &str, hunt: &str, check: &str) -> (Engine, Runner, support::Stubs) {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    let hunt = format!("phase=hunt {hunt} cost=1");
    let check = format!("phase=check real=1 {check} cost=1");
    engine.queue_job(job_with_profile(scan_id, "standard", ["phase=recon list=ok cost=1", &hunt, &check, "phase=report cost=1"]));
    runner.run(&["run", "--once"], "");
    (engine, runner, stubs)
}

#[test]
fn an_update_that_builds_but_leaves_an_invalid_ledger_is_checked_again_after_the_repair() {
    let (engine, _runner, stubs) = run_with_hunt("scan_v", "update=invalid");

    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "failed", "{result}");
    let said = result["error"].as_str().unwrap();
    assert!(said.contains("hunt phase") && said.contains("repair run did not fix"), "{said}");
    assert!(!said.contains("already used"), "{said}");
    assert!(stubs.repair_prompt().contains("coverage-ledger.json"));
}

#[test]
fn a_units_reviewed_paths_are_computed_from_its_checks_whatever_the_hunter_wrote() {
    let (engine, _runner, _stubs) = run_with_hunt("scan_w", "update=wrongpaths");

    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let ledger = ledger_of(result);
    let covered = ledger.iter().find(|unit| unit["status"] == "covered").unwrap();
    assert_eq!(covered["reviewed_paths"], serde_json::json!(["src/upload.ts", "src/second.ts"]));
}

#[test]
fn a_stopped_hunt_with_one_bad_unit_update_is_sent_with_the_good_unit_kept_and_the_bad_one_put_back() {
    let (engine, _runner, _stubs) = run_with_hunt("scan_p", "update=halfbad stop=limit");

    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let ledger = ledger_of(result);
    assert_eq!(ledger.iter().filter(|unit| unit["status"] == "covered").count(), 1, "{ledger:?}");
    assert_eq!(ledger.iter().filter(|unit| unit["status"] == "planned").count(), 2, "{ledger:?}");
    let report = result["files"]["REPORT.md"].as_str().unwrap();
    assert!(report.starts_with("PARTIAL: money ran out;"), "{report}");
    assert!(report.contains("1 unit's update was not kept"), "{report}");
    assert!(report.contains("kept as it was before the update, or left out if it was new"), "{report}");
    assert!(!report.contains("count as not covered"), "{report}");
}

#[test]
fn a_stopped_hunt_with_one_bad_unit_that_gives_one_error_line_keeps_the_good_unit() {
    let (engine, _runner, _stubs) = run_with_hunt("scan_q", "update=onebad stop=limit");

    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let ledger = ledger_of(result);
    assert_eq!(ledger.iter().filter(|unit| unit["status"] == "covered").count(), 1, "{ledger:?}");
    assert!(result["files"]["REPORT.md"].as_str().unwrap().contains("1 unit's update was not kept"));
}

fn upload_unit(result: &serde_json::Value) -> serde_json::Value {
    ledger_of(result).into_iter().find(|unit| unit["surface"] == "src/upload.ts#POST /upload").unwrap()
}

#[test]
fn a_verifiers_check_joins_the_hunters_and_the_hunter_stays_the_owner() {
    let (engine, _runner, _stubs) = run_with_hunt_and_check("scan_x", "update=candidate", "verify=ok");

    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let unit = upload_unit(result);
    assert_eq!(unit["agent_id"], "hunter-1");
    assert_eq!(unit["status"], "covered");
    let owners: Vec<_> = unit["local_checks"].as_array().unwrap().iter().map(|check| check["agent_id"].as_str().unwrap()).collect();
    assert_eq!(owners, ["hunter-1", "verifier-1"]);
}

fn tools_offered_to(stubs: &support::Stubs, prompt_holds: &str) -> String {
    let runs = stubs.agent_runs();
    let run = runs.iter().find(|run| run.prompt.contains(prompt_holds)).expect("the run started");
    run.value_of("--tools").unwrap_or_default().to_string()
}

#[test]
fn a_verifier_that_writes_itself_as_owner_is_refused_and_the_unit_is_left_as_the_hunter_wrote_it() {
    let (engine, _runner, _stubs) = run_with_hunt_and_check("scan_y", "update=candidate", "verify=overwrite");

    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let unit = upload_unit(result);
    assert_eq!(unit["agent_id"], "hunter-1");
    assert_eq!(unit["status"], "candidate");
    assert_eq!(unit["local_checks"].as_array().unwrap().len(), 1);
}

#[test]
fn a_refused_verifier_update_gets_one_more_check_run_and_the_second_one_is_applied() {
    let (engine, _runner, stubs) = run_with_hunt_and_check("scan_z", "update=candidate", "verify=overwrite-then-ok");

    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    assert!(stubs.reverify_prompt().contains("upload.ts"), "the second run names the unit");
    assert_eq!(tools_offered_to(&stubs, "second run of the check"), "Read,Glob,Grep,Skill,Write,Edit,Agent");
    assert_eq!(agent_runs(result), [("recon", 1), ("hunt", 1), ("check", 2), ("report", 1)]);
    let unit = upload_unit(result);
    assert_eq!(unit["agent_id"], "hunter-1");
    assert_eq!(unit["status"], "covered");
    assert_eq!(unit["local_checks"].as_array().unwrap().len(), 2);
}

#[test]
fn a_unit_still_without_an_independent_check_after_the_second_run_stays_a_candidate() {
    let (engine, _runner, stubs) = run_with_hunt_and_check("scan_u", "update=candidate", "verify=overwrite");

    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    assert!(!stubs.reverify_prompt().is_empty(), "the second run happened");
    assert_eq!(upload_unit(result)["status"], "candidate");
}

#[test]
fn with_no_money_left_a_candidate_without_an_independent_check_is_deferred_with_a_reason() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    let mut job: serde_json::Value = serde_json::from_str(&job_with_profile(
        "scan_t2",
        "standard",
        [
            "phase=recon list=ok cost=1",
            "phase=hunt update=candidate cost=1",
            "phase=check real=1 verify=overwrite cost=1",
            "phase=report cost=1",
        ],
    ))
    .unwrap();
    job["profileCapUsd"] = 3.into();
    engine.queue_job(job.to_string());

    runner.run(&["run", "--once"], "");

    assert!(stubs.reverify_prompt().is_empty(), "no second run without money");
    let (_, result) = &engine.results()[0];
    let unit = upload_unit(result);
    assert_eq!(unit["status"], "deferred", "{result}");
    assert!(unit["unresolved"][0].as_str().unwrap().contains("no money was left"));
}

#[test]
fn a_unit_whose_checks_are_plain_sentences_is_hunted_again_and_a_good_unit_is_kept() {
    let (engine, _runner, stubs) = run_with_hunt("scan_s", "update=stringchecks-fixed");

    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let ledger = ledger_of(result);
    assert_eq!(ledger.iter().filter(|unit| unit["status"] == "covered").count(), 2, "{ledger:?}");
    assert!(stubs.rehunt_prompt().contains("upload.ts"), "the rejected unit was hunted again");
    assert_eq!(tools_offered_to(&stubs, "second run of the hunt"), "Read,Glob,Grep,Skill,Write,Edit,Agent");
    assert_eq!(agent_runs(result), [("recon", 1), ("hunt", 2), ("check", 1), ("report", 1)]);
}

#[test]
fn a_unit_still_malformed_after_the_second_hunt_ends_deferred_with_a_reason() {
    let (engine, _runner, _stubs) = run_with_hunt("scan_t", "update=stringchecks");

    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let ledger = ledger_of(result);
    let deferred: Vec<_> = ledger.iter().filter(|unit| unit["status"] == "deferred").collect();
    assert_eq!(deferred.len(), 1, "{ledger:?}");
    assert!(deferred[0]["unresolved"][0].as_str().unwrap().contains("second hunt run"));
    assert_eq!(ledger.iter().filter(|unit| unit["status"] == "covered").count(), 1, "{ledger:?}");
}

#[test]
fn a_new_units_reviewed_paths_are_computed_from_its_checks_too() {
    let (engine, _runner, _stubs) = run_with_hunt("scan_n", "update=newunit");

    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let ledger = ledger_of(result);
    let added = ledger.iter().find(|unit| unit["surface"] == "src/new.ts#GET /new").unwrap();
    assert_eq!(added["reviewed_paths"], serde_json::json!(["src/new.ts", "src/second.ts"]));
}

#[test]
fn a_changed_order_of_canonical_refs_is_not_a_change_of_the_unit() {
    let (engine, _runner, _stubs) = run_with_hunt("scan_o", "update=reordered");

    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(ledger_of(result).iter().filter(|unit| unit["status"] == "covered").count(), 1);
}

#[test]
fn a_malformed_new_unit_is_reported_in_the_builders_words_not_as_a_stack_trace() {
    let (_engine, _runner, stubs) = run_with_hunt("scan_n", "update=malformed");

    let said = stubs.repair_prompt();
    assert!(said.contains("ledger-updates.json") && said.contains("updates[0].canonical_refs"), "{said}");
    assert!(!said.contains("node:internal") && !said.contains("Error:") && !said.contains(" at "), "{said}");
}
