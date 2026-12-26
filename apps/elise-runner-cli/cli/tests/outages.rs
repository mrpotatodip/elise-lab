use crate::support;

use serde_json::{json, Value};
use support::{clean_critic, hunted_unit, job_with_profile, recon_entry, recon_rule, Engine, Runner, Stubs, CODE};

const PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];
const HUNTER: &str = "You are one hunter";
const RECON: &str = "You are the reconnaissance run";
const WAIT_MS: u64 = 400;

struct Scan {
    engine: Engine,
    runner: Runner,
    stubs: Stubs,
}

fn staged(rules: &[Value]) -> Scan {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner.new_flow();
    runner.env.push(("ELISE_OUTAGE_WAIT_MS", WAIT_MS.to_string()));
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/api.ts", "export const users = 1;\n");
    stubs.script_agents(&[rules, &[clean_critic()]].concat());
    Scan { engine, runner, stubs }
}

impl Scan {
    fn run(&mut self) -> Value {
        self.engine.queue_job(job_with_profile("scan_out", "standard", PHASES));
        self.runner.run(&["run", "--once"], "");
        self.engine.results().remove(0).1
    }

    fn prompts(&self, start: &str) -> Vec<String> {
        self.stubs.agent_runs().into_iter().map(|run| run.prompt).filter(|prompt| prompt.starts_with(start)).collect()
    }
}

fn recon() -> Value {
    recon_rule(&[
        recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control"),
        recon_entry("src/api.ts#POST /users", "src/upload.ts", "Resource and file handling"),
    ])
}

fn covered(from: usize, to: usize) -> Value {
    let units: Vec<Value> = (from..=to).map(|n| hunted_unit(&format!("u{n}"), "src/upload.ts", &[])).collect();
    json!({ "units": units, "candidates": [] })
}

fn hunter(answer: Value) -> Value {
    json!({ "when": [HUNTER], "answer": answer })
}

fn only(times: u64, mut rule: Value) -> Value {
    rule["times"] = json!(times);
    rule
}

fn overloaded(mut rule: Value) -> Value {
    rule["fails"] = json!({"api_error_status": 529, "result": "API Error: Repeated 529 Overloaded errors"});
    rule
}

fn crashes(mut rule: Value) -> Value {
    rule["crash"] = json!("the agent said: boom");
    rule
}

fn json_file(result: &Value, name: &str) -> Value {
    serde_json::from_str(result["files"][name].as_str().unwrap_or_else(|| panic!("no {name}: {result}"))).unwrap()
}

#[test]
fn a_short_outage_is_waited_out_and_leaves_the_bad_answer_its_retry() {
    let bad = json!({"units": [], "candidates": []});
    let mut scan = staged(&[recon(), only(2, overloaded(hunter(covered(1, 2)))), only(1, hunter(bad)), hunter(covered(1, 2))]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(json_file(&result, "run-metadata.json")["run_status"], "complete");
    let hunts = scan.prompts(HUNTER);
    assert_eq!(hunts.len(), 4, "two outages, a bad answer and its retry");
    assert!(hunts[..3].iter().all(|prompt| !prompt.contains("was refused")) && hunts[3].contains("was refused"));
    let tries: Vec<u64> = scan
        .stubs
        .agent_events()
        .iter()
        .filter(|event| event["rule"] == 1 && event["event"] == "start")
        .map(|event| event["at"].as_u64().unwrap())
        .collect();
    assert!(tries[1] - tries[0] >= WAIT_MS, "the second try waited: {tries:?}");
}

#[test]
fn a_recon_run_that_crashes_once_is_run_again() {
    let mut scan = staged(&[only(1, crashes(recon())), recon(), hunter(covered(1, 2))]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.prompts(RECON).len(), 2);
}

#[test]
fn a_recon_run_that_crashes_twice_fails_the_scan_with_what_claude_said() {
    let mut scan = staged(&[crashes(recon())]);

    let result = scan.run();

    assert_eq!(result["state"], "failed", "{result}");
    assert!(result["error"].as_str().unwrap().contains("boom"), "{result}");
    assert_eq!(scan.stubs.agent_runs().len(), 2);
}

#[test]
fn runs_that_keep_crashing_with_no_answer_between_end_the_scan_as_resumable() {
    let critic = crashes(json!({ "when": [support::CRITIC] }));
    let mut scan = staged(&[recon(), crashes(hunter(covered(1, 2))), critic]);

    let result = scan.run();

    assert_eq!(result["state"], "failed", "{result}");
    let error = result["error"].as_str().unwrap();
    assert!(error.contains("kept crashing") && error.contains("boom") && error.contains("Resume"), "{error}");
    assert!(scan.stubs.work_folder("scan_out").is_dir(), "the work is kept");
}

#[test]
fn a_hunter_that_crashes_twice_defers_its_areas_and_keeps_the_other_results() {
    let entries: Vec<Value> = (100..120)
        .map(|n| {
            let mut entry = recon_entry(&format!("src/api.ts#GET /r{}", n / 10), "src/api.ts", "Access control");
            entry["boundary"] = json!(format!("src/api.ts#guard{n}"));
            entry
        })
        .collect();
    let one = json!({ "when": [HUNTER, "\"coverage_id\":\"u1\","], "answer": covered(1, 10) });
    let other = crashes(json!({ "when": [HUNTER, "\"coverage_id\":\"u11\","] }));
    let mut scan = staged(&[recon_rule(&entries), one, other]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.prompts(HUNTER).len(), 3, "one retry for the job that crashed only");
    let ledger = json_file(&result, "coverage-ledger.json");
    let count = |status: &str| ledger.as_array().unwrap().iter().filter(|unit| unit["status"] == status).count();
    assert_eq!((count("covered"), count("deferred")), (10, 10), "{ledger}");
    assert_eq!(json_file(&result, "run-metadata.json")["incomplete_reason"], "area_not_checked");
}
