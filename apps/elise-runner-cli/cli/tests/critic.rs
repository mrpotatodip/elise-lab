mod support;

use serde_json::{json, Value};
use support::{clean_critic, hunted_unit, job_with_profile, recon_entry, recon_rule, AgentRunGiven, Engine, Runner, Stubs, CODE, CRITIC};

const PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];
const HUNTER: &str = "You are one hunter";
const CHECKER: &str = "You are one checker";
const API: &str = "u1";
const UPLOAD: &str = "u2";

struct Scan {
    engine: Engine,
    runner: Runner,
    stubs: Stubs,
    job: Value,
}

fn staged(profile: &str, rules: &[Value]) -> Scan {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner.new_flow();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/api.ts", "export const users = 1;\n");
    stubs.repo_file("src/admin.ts", "export const admin = 1;\n");
    stubs.script_agents(rules);
    let job = serde_json::from_str(&job_with_profile("scan_k", profile, PHASES)).unwrap();
    Scan { engine, runner, stubs, job }
}

impl Scan {
    fn run(&mut self) -> Value {
        self.engine.queue_job(self.job.to_string());
        self.runner.run(&["run", "--once"], "");
        self.engine.results().remove(0).1
    }

    fn runs_of(&self, start: &str) -> Vec<AgentRunGiven> {
        self.stubs.agent_runs().into_iter().filter(|run| run.prompt.starts_with(start)).collect()
    }
}

fn recon(cost: f64) -> Value {
    let mut rule = recon_rule(&[
        recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control"),
        recon_entry("src/upload.ts#POST /upload", "src/upload.ts", "Resource and file handling"),
    ]);
    rule["cost"] = json!(cost);
    rule
}

fn first_hunter() -> Value {
    let units = [hunted_unit(API, "src/api.ts", &[]), hunted_unit(UPLOAD, "src/upload.ts", &[])];
    json!({ "when": [HUNTER, "Your agent ID is hunter-1."], "answer": { "units": units, "candidates": [] } })
}

fn later_hunter(agent: &str, ids: &[&str]) -> Value {
    let units: Vec<Value> = ids.iter().map(|id| hunted_unit(id, "src/admin.ts", &[])).collect();
    json!({ "when": [HUNTER, format!("Your agent ID is {agent}.")], "answer": { "units": units, "candidates": [] } })
}

fn missing(surface: &str) -> Value {
    json!({
        "surface": surface, "boundary": "src/admin.ts#guard", "subsystem": "packages/api",
        "attack_class": "ATTACK-CLASSES.md#Access control", "starting_paths": ["src/admin.ts"],
        "selected_companion_blocks": [], "excluded_blocks": [], "reason": "no unit covers the admin route"
    })
}

fn found(missing_units: &[Value], reassign: &[&str]) -> Value {
    let reasons: serde_json::Map<String, Value> =
        reassign.iter().map(|id| (id.to_string(), json!("the size limit was never read"))).collect();
    json!({ "missing_units": missing_units, "reassign_ids": reassign, "reassign_reasons": reasons, "resolved_prior_leads": [], "stop": false })
}

fn critic_after(wave: u32, answer: Value) -> Value {
    json!({ "when": [CRITIC, format!("after hunter wave {wave}.")], "answer": answer })
}

fn json_file(result: &Value, name: &str) -> Value {
    serde_json::from_str(result["files"][name].as_str().unwrap_or_else(|| panic!("no {name}: {result}"))).unwrap()
}

fn unit(result: &Value, surface: &str) -> Value {
    let ledger = json_file(result, "coverage-ledger.json");
    let found = ledger.as_array().unwrap().iter().find(|unit| unit["surface"] == surface);
    found.cloned().unwrap_or_else(|| panic!("no unit for {surface}: {ledger}"))
}

fn passes(result: &Value) -> Value {
    json_file(result, "run-metadata.json")["critic_passes"].clone()
}

fn state(unit: &Value) -> (&str, u64, Option<&str>) {
    (unit["status"].as_str().unwrap(), unit["wave"].as_u64().unwrap(), unit["agent_id"].as_str())
}

const UPLOADS: &str = "src/upload.ts#POST /upload";
const ADMIN: &str = "src/admin.ts#GET /admin";
const EXPORT: &str = "src/admin.ts#GET /export";

#[test]
fn quick_runs_one_critic_after_its_one_hunt_and_defers_the_gaps_it_found() {
    let mut scan = staged("quick", &[recon(0.0), first_hunter(), critic_after(1, found(&[missing(ADMIN)], &[UPLOAD]))]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!((scan.runs_of(HUNTER).len(), scan.runs_of(CRITIC).len()), (1, 1));
    assert_eq!(passes(&result), json!([{"wave": 1, "accepted": 2}]));
    for surface in [ADMIN, UPLOADS] {
        let left = unit(&result, surface);
        assert_eq!(
            (left["status"].as_str(), left["unresolved"][0].as_str()),
            (Some("deferred"), Some("quick_profile_final_critic")),
            "{left}"
        );
    }
    let reopened = unit(&result, UPLOADS);
    assert_eq!(state(&reopened), ("deferred", 2, None));
    let attempt = &reopened["attempts"][0];
    assert_eq!(
        (attempt["wave"].as_u64(), attempt["agent_id"].as_str(), attempt["status"].as_str()),
        (Some(1), Some("hunter-1"), Some("covered"))
    );
    assert_eq!(attempt["reassignment_reason"], "the size limit was never read");
    assert_eq!(unit(&result, ADMIN)["canonical_refs"]["subsystem"], "profile/quick/all-in-scope-subsystems");
    assert_eq!(json_file(&result, "run-metadata.json")["run_status"], "complete");
}

#[test]
fn a_critic_gap_that_stays_bad_is_named_and_the_good_ones_are_kept() {
    let mut nowhere = missing("src/gone.ts#GET /gone");
    nowhere["starting_paths"] = json!(["src/gone.ts"]);
    let mut scan = staged("quick", &[recon(0.0), first_hunter(), critic_after(1, found(&[nowhere, missing(ADMIN)], &[]))]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.runs_of(CRITIC).len(), 2, "one retry");
    assert_eq!(unit(&result, ADMIN)["status"], "deferred");
    assert_eq!(json_file(&result, "run-metadata.json")["incomplete_reason"], "area_not_checked");
    assert!(result["files"]["REPORT.md"].as_str().unwrap().contains("missing\\_units\\[0\\]"), "{result}");
}

#[test]
fn standard_hunts_the_critics_gaps_once_and_a_last_critic_defers_what_is_left() {
    let mut scan = staged(
        "standard",
        &[
            recon(0.0),
            first_hunter(),
            critic_after(1, found(&[missing(ADMIN)], &[UPLOAD])),
            later_hunter("hunter-2", &["u1", "u2"]),
            critic_after(2, found(&[missing(EXPORT)], &[])),
        ],
    );

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!((scan.runs_of(HUNTER).len(), scan.runs_of(CRITIC).len()), (2, 2));
    assert_eq!(passes(&result), json!([{"wave": 1, "accepted": 2}, {"wave": 2, "accepted": 1}]));
    let reopened = unit(&result, UPLOADS);
    assert_eq!(state(&reopened), ("covered", 2, Some("hunter-2")));
    assert_eq!(reopened["attempts"][0]["agent_id"], "hunter-1");
    assert_eq!(reopened["local_checks"].as_array().unwrap().len(), 1, "only the new attempt's check is live: {reopened}");
    assert_eq!(state(&unit(&result, ADMIN)), ("covered", 2, Some("hunter-2")));
    let left = unit(&result, EXPORT);
    assert_eq!(
        (left["status"].as_str(), left["unresolved"][0].as_str()),
        (Some("deferred"), Some("standard_profile_last_critic")),
        "{left}"
    );
    let asked = scan.runs_of(HUNTER).remove(1).prompt;
    assert!(asked.contains("the size limit was never read") && asked.contains("no unit covers the admin route"), "{asked}");
}

#[test]
fn deep_hunts_again_until_a_critic_finds_nothing() {
    let mut scan = staged(
        "deep",
        &[
            recon(0.0),
            first_hunter(),
            critic_after(1, found(&[missing(ADMIN)], &[])),
            later_hunter("hunter-2", &["u1"]),
            critic_after(2, found(&[missing(EXPORT)], &[])),
            later_hunter("hunter-3", &["u1"]),
            critic_after(3, found(&[], &[])),
        ],
    );

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!((scan.runs_of(HUNTER).len(), scan.runs_of(CRITIC).len()), (3, 3));
    assert_eq!(
        passes(&result),
        json!([
            {"wave": 1, "accepted": 1, "converged": false},
            {"wave": 2, "accepted": 1, "converged": true},
            {"wave": 3, "accepted": 0, "converged": true}
        ])
    );
    assert_eq!(state(&unit(&result, EXPORT)), ("covered", 3, Some("hunter-3")));
}

#[test]
fn deep_stops_its_critic_waves_after_two_converged_passes_in_a_row() {
    let mut scan = staged(
        "deep",
        &[
            recon(0.0),
            first_hunter(),
            critic_after(1, found(&[missing(ADMIN)], &[])),
            later_hunter("hunter-2", &["u1"]),
            critic_after(2, found(&[missing(EXPORT)], &[])),
            later_hunter("hunter-3", &["u1"]),
            critic_after(3, found(&[missing("src/admin.ts#GET /health")], &[])),
            later_hunter("hunter-4", &["u1"]),
        ],
    );

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!((scan.runs_of(HUNTER).len(), scan.runs_of(CRITIC).len()), (4, 3));
    assert_eq!(
        passes(&result),
        json!([
            {"wave": 1, "accepted": 1, "converged": false},
            {"wave": 2, "accepted": 1, "converged": true},
            {"wave": 3, "accepted": 1, "converged": true}
        ])
    );
}

#[test]
fn quick_and_standard_critic_passes_carry_no_converged_field() {
    let mut scan = staged("quick", &[recon(0.0), first_hunter(), critic_after(1, found(&[], &[]))]);

    let result = scan.run();

    assert_eq!(passes(&result), json!([{"wave": 1, "accepted": 0}]));
}

#[test]
fn deep_stops_when_the_money_for_hunting_is_gone() {
    let mut again = critic_after(1, found(&[], &[UPLOAD]));
    again["cost"] = json!(9);
    let mut scan = staged("deep", &[recon(0.0), first_hunter(), again]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!((scan.runs_of(HUNTER).len(), scan.runs_of(CRITIC).len()), (1, 1));
    assert_eq!(state(&unit(&result, UPLOADS)), ("deferred", 2, None));
    assert_eq!(unit(&result, UPLOADS)["unresolved"][0], "money_exhausted");
    assert_eq!(json_file(&result, "run-metadata.json")["incomplete_reason"], "money_exhausted");
}

#[test]
fn a_critic_that_gives_no_usable_answer_never_counts_as_having_run() {
    let unusable = json!({ "when": [CRITIC], "text": "I looked around." });
    for profile in ["quick", "standard", "deep"] {
        let mut scan = staged(profile, &[recon(0.0), first_hunter(), unusable.clone()]);

        let result = scan.run();

        assert_eq!(result["state"], "succeeded", "{profile}: {result}");
        assert_eq!(scan.runs_of(CRITIC).len(), 2, "{profile}: one retry");
        assert!(passes(&result).is_null(), "{profile}: {result}");
        let ledger = result["files"]["coverage-ledger.json"].as_str().unwrap();
        assert!(!ledger.contains("final_critic") && !ledger.contains("last_critic"), "{profile}: {ledger}");
        let details = json_file(&result, "run-metadata.json");
        assert_eq!(
            (details["run_status"].as_str(), details["incomplete_reason"].as_str()),
            (Some("incomplete"), Some("verification_unavailable")),
            "{profile}"
        );
        assert!(result["files"]["REPORT.md"].as_str().unwrap().contains("makes no claim of clean coverage"), "{profile}: {result}");
    }
}

#[test]
fn a_critic_that_names_no_known_unit_is_asked_again() {
    let retried = json!({ "when": [CRITIC, "was refused", "u9"], "answer": found(&[], &[]) });
    let mut scan = staged("standard", &[recon(0.0), first_hunter(), retried, critic_after(1, found(&[], &["u9"]))]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.runs_of(CRITIC).len(), 2);
    assert_eq!(passes(&result), json!([{"wave": 1, "accepted": 0}]));
}

#[test]
fn the_critic_is_given_the_skills_rules_the_ledger_and_what_the_hunters_left_uncovered() {
    let mut hunter = first_hunter();
    hunter["answer"]["uncovered"] = json!([{"surface": "src/admin.ts#cron", "reason": "a job nobody mapped"}]);
    let mut scan = staged("standard", &[recon(0.0), hunter, clean_critic()]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let run = scan.runs_of(CRITIC).remove(0);
    for part in ["The critic checks for unmapped entry points", "\"reassign_ids\"", "An API with uploads.", UPLOADS, "a job nobody mapped"]
    {
        assert!(run.prompt.contains(part), "no {part:?} in the critic's prompt: {}", run.prompt);
    }
    assert!(!run.prompt.contains("%2Fupload"), "the critic sees short IDs only: {}", run.prompt);
    assert_eq!(run.value_of("--tools"), Some("Read,Glob,Grep"));
}

#[test]
fn a_scoped_scan_records_a_gap_outside_its_folders_without_hunting_it() {
    let mut outside = missing("elsewhere.ts#main");
    outside["starting_paths"] = json!(["elsewhere.ts"]);
    let mut scan = staged("deep", &[recon(0.0), first_hunter(), critic_after(1, found(&[outside], &[]))]);
    scan.stubs.repo_file("elsewhere.ts", "export const other = 1;\n");
    scan.job["scopePaths"] = json!(["src"]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.runs_of(HUNTER).len(), 1);
    let noted = unit(&result, "elsewhere.ts#main");
    assert_eq!(
        (noted["status"].as_str(), noted["unresolved"][0].as_str()),
        (Some("out_of_scope"), Some("no unit covers the admin route")),
        "{noted}"
    );
    assert_eq!(passes(&result), json!([{"wave": 1, "accepted": 0, "converged": true}]));
}

#[test]
fn a_candidate_of_a_reopened_unit_stays_on_that_unit_and_is_still_checked() {
    let candidate = json!({"fingerprint": "fp-1", "proposed_verdict": "confirmed", "title": "Upload accepts any type", "trace": [{"kind": "sink", "file": "src/upload.ts", "line": 1, "scope": "upload", "description": "the write"}]});
    let units = [hunted_unit(API, "src/upload.ts", &[]), hunted_unit(UPLOAD, "src/upload.ts", &["fp-1"])];
    let first = json!({ "when": [HUNTER, "Your agent ID is hunter-1."], "answer": { "units": units, "candidates": [candidate] } });
    let rejected = json!({
        "verdict": "rejected", "fingerprint": "fp-1", "title": "Not a problem", "description": "A claim.", "claimed_root_cause": "A cause.",
        "trace": candidate["trace"].clone(), "evidence": [{"file": "src/upload.ts", "line": 1, "description": "the check"}], "reason": "The type is checked."
    });
    let checker = json!({ "when": [CHECKER], "answer": {"decision": "rejected", "record": rejected} });
    for profile in ["quick", "standard"] {
        let rules = [
            recon(0.0),
            first.clone(),
            critic_after(1, found(&[], &[UPLOAD])),
            later_hunter("hunter-2", &["u1"]),
            clean_critic(),
            checker.clone(),
        ];
        let mut scan = staged(profile, &rules);

        let result = scan.run();

        assert_eq!(result["state"], "succeeded", "{profile}: {result}");
        assert_eq!(scan.runs_of(CHECKER).len(), 1, "{profile}");
        let held = unit(&result, UPLOADS);
        let checkers: Vec<&str> =
            held["local_checks"].as_array().unwrap().iter().map(|check| check["agent_id"].as_str().unwrap()).collect();
        let owner = held["agent_id"].as_str().unwrap_or_default();
        assert_eq!(checkers, [owner, "checker-1"], "{profile}: {held}");
        let (status, expected_owner, gap) = if profile == "quick" {
            ("blocked", "hunter-1", Some("coverage_critic_gap (quick_profile_final_critic): the size limit was never read"))
        } else {
            ("covered", "hunter-2", None)
        };
        assert_eq!((held["status"].as_str(), owner, held["unresolved"][0].as_str()), (Some(status), expected_owner, gap), "{held}");
    }
}
