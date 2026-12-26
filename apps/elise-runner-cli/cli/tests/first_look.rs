use crate::early_checks::record;
use crate::support;

use serde_json::{json, Value};
use support::{
    candidate, clean_critic, facts_answer, hunted_unit, job_with_profile, numbered_lines, recon_entry, recon_rule, Engine, Runner, Stubs,
    CODE,
};

const PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];
const HUNTER: &str = "You are one hunter";
const FIRST_LOOK: &str = "This is the First look";
const SLOW_RECON_MS: u64 = 6000;
const ROUTE_FILE: &str = "import { Hono } from 'hono';\nexport const app = new Hono();\napp.get('/a', handler);\n";
const SURFACE: &str = "src/upload.ts#GET /a";

struct Scan {
    engine: Engine,
    runner: Runner,
    stubs: Stubs,
    job: Value,
}

fn staged(files: &[(&str, &str)], rules: &[Value]) -> Scan {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner.new_flow();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    for (path, text) in files {
        stubs.repo_file(path, text);
    }
    stubs.script_agents(rules);
    let job = serde_json::from_str(&job_with_profile("scan_fl", "standard", PHASES)).unwrap();
    Scan { engine, runner, stubs, job }
}

fn routed(rules: &[Value]) -> Scan {
    let route_file = format!("{ROUTE_FILE}{}", numbered_lines());
    staged(&[("src/api.ts", "export const users = 1;\n"), ("src/upload.ts", &route_file)], rules)
}

impl Scan {
    fn run(&mut self) -> Value {
        self.engine.queue_job(self.job.to_string());
        self.runner.run(&["run", "--once"], "");
        self.engine.results().remove(0).1
    }

    fn first_looks(&self) -> Vec<support::AgentRunGiven> {
        self.stubs.agent_runs().into_iter().filter(|run| run.prompt.contains(FIRST_LOOK)).collect()
    }

    fn hunters(&self) -> Vec<support::AgentRunGiven> {
        self.first_looks_apart().into_iter().filter(|run| run.prompt.starts_with(HUNTER)).collect()
    }

    fn first_looks_apart(&self) -> Vec<support::AgentRunGiven> {
        self.stubs.agent_runs().into_iter().filter(|run| !run.prompt.contains(FIRST_LOOK)).collect()
    }
}

fn recon(entries: &[Value], sleep_ms: u64) -> Value {
    let mut rule = recon_rule(entries);
    if sleep_ms > 0 {
        rule["sleepMs"] = json!(sleep_ms);
    }
    rule
}

fn first_look(answer: Value) -> Value {
    json!({ "when": [HUNTER, FIRST_LOOK, SURFACE], "answer": answer })
}

fn five_classes(candidate_at: Option<(&str, &str)>) -> Value {
    five_classes_in("src/upload.ts", candidate_at)
}

fn five_classes_in(file: &str, candidate_at: Option<(&str, &str)>) -> Value {
    let units: Vec<Value> = (1..=5)
        .map(|n| match candidate_at {
            Some((id, print)) if id == format!("u{n}") => hunted_unit(id, file, &[print]),
            _ => hunted_unit(&format!("u{n}"), file, &[]),
        })
        .collect();
    let candidates: Vec<Value> = candidate_at.map(|(_, print)| candidate(print)).into_iter().collect();
    json!({ "units": units, "candidates": candidates })
}

fn json_file(result: &Value, name: &str) -> Value {
    serde_json::from_str(result["files"][name].as_str().unwrap_or_else(|| panic!("no {name}: {result}"))).unwrap()
}

fn ledger(result: &Value) -> Vec<Value> {
    json_file(result, "coverage-ledger.json").as_array().unwrap().clone()
}

fn time_of(stubs: &Stubs, event: &str, rule: u64) -> u128 {
    let events = stubs.agent_events();
    let found = events.iter().find(|seen| seen["event"] == "start" && seen["rule"] == rule).expect("the rule's run started");
    if event == "start" {
        return found["at"].as_u64().unwrap().into();
    }
    let end = events.iter().find(|seen| seen["event"] == "end" && seen["pid"] == found["pid"]).expect("the rule's run ended");
    end["at"].as_u64().unwrap().into()
}

#[test]
fn the_first_look_starts_before_recon_has_answered() {
    let entries = [recon_entry(SURFACE, "src/upload.ts", "Access control")];
    let mut scan = routed(&[recon(&entries, SLOW_RECON_MS), first_look(five_classes(None)), clean_critic()]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let started = time_of(&scan.stubs, "start", 1);
    let recon_ended = time_of(&scan.stubs, "end", 0);
    assert!(started < recon_ended, "the first look started at {started}, recon ended at {recon_ended}");
}

#[test]
fn a_repo_with_no_route_and_no_marked_line_gets_no_first_look() {
    let mut scan = staged(
        &[("src/api.ts", "export const users = 1;\n"), ("src/upload.ts", &numbered_lines())],
        &[recon_rule(&[recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control")]), clean_critic()],
    );
    scan.stubs.script_agents(&[
        recon_rule(&[recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control")]),
        json!({ "when": [HUNTER], "answer": { "units": [hunted_unit("u1", "src/api.ts", &[])], "candidates": [] } }),
        clean_critic(),
    ]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert!(scan.first_looks().is_empty(), "{:?}", scan.first_looks().iter().map(|run| &run.prompt).collect::<Vec<_>>());
    assert_eq!(scan.hunters().len(), 1);
}

#[test]
fn a_marked_line_that_belongs_to_no_route_makes_its_file_a_place() {
    let marked = "export function run(code) {\n  return eval(code);\n}\n";
    let mut scan = staged(
        &[("src/api.ts", marked)],
        &[
            recon_rule(&[recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control")]),
            json!({ "when": [HUNTER, FIRST_LOOK, "src/api.ts#marked code"], "answer": five_classes_in("src/api.ts", None) }),
            json!({ "when": [HUNTER], "answer": { "units": [hunted_unit("u1", "src/api.ts", &[])], "candidates": [] } }),
            clean_critic(),
        ],
    );

    scan.run();

    let asked = scan.first_looks();
    assert_eq!(asked.len(), 1, "{:?}", asked.iter().map(|run| &run.prompt).collect::<Vec<_>>());
    assert!(asked[0].prompt.contains("eval(code)"), "{}", asked[0].prompt);
}

#[test]
fn an_answer_covers_the_units_of_its_place_and_class_and_the_hunt_asks_only_the_class_recon_added() {
    let entries =
        [recon_entry(SURFACE, "src/upload.ts", "Access control"), recon_entry(SURFACE, "src/upload.ts", "Feature abuse and data leakage")];
    let hunter = json!({ "when": [HUNTER], "answer": { "units": [hunted_unit("u1", "src/upload.ts", &[])], "candidates": [] } });
    let mut scan = routed(&[recon(&entries, 0), first_look(five_classes(None)), hunter, clean_critic()]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let hunted = scan.hunters();
    assert_eq!(hunted.len(), 1, "{:?}", hunted.iter().map(|run| &run.prompt).collect::<Vec<_>>());
    assert!(hunted[0].prompt.contains("ATTACK-CLASSES.md#Feature abuse and data leakage"), "{}", hunted[0].prompt);
    assert!(!hunted[0].prompt.contains("\"attack_class\":\"ATTACK-CLASSES.md#Access control\""), "{}", hunted[0].prompt);
    let owners: Vec<(String, String)> = ledger(&result)
        .iter()
        .map(|unit| (unit["attack_class"].as_str().unwrap().to_string(), unit["agent_id"].as_str().unwrap().to_string()))
        .collect();
    assert!(owners.iter().any(|(class, owner)| class.ends_with("#Access control") && owner.starts_with("first-look")), "{owners:?}");
    assert!(
        owners.iter().any(|(class, owner)| class.ends_with("#Feature abuse and data leakage") && owner.starts_with("hunter")),
        "{owners:?}"
    );
}

#[test]
fn one_place_is_one_question_with_its_code_and_the_repo_index_in_the_prompt_and_no_file_access() {
    let entries = [recon_entry(SURFACE, "src/upload.ts", "Access control")];
    let mut scan = routed(&[recon(&entries, 0), first_look(five_classes(None)), clean_critic()]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let asked = scan.first_looks();
    assert_eq!(asked.len(), 1);
    let prompt = &asked[0].prompt;
    assert_eq!(asked[0].value_of("--tools"), Some(""), "{:?}", asked[0].args);
    for part in [SURFACE, "app.get('/a', handler);", "src/api.ts", "ATTACK-CLASSES.md#Injection", "ATTACK-CLASSES.md#Business logic"] {
        assert!(prompt.contains(part), "no {part:?} in the first look's prompt: {prompt}");
    }
    assert!(!prompt.contains("The architecture notes of this audit"), "{prompt}");
}

#[test]
fn a_problem_the_first_look_found_is_checked_and_sent_while_recon_still_runs() {
    let entries = [recon_entry(SURFACE, "src/upload.ts", "Access control")];
    let checker = json!({ "when": ["Candidate fingerprint: fp-1\n"], "answer": facts_answer(record("confirmed", "fp-1")) });
    let found = five_classes(Some(("u2", "fp-1")));
    let mut scan = routed(&[recon(&entries, SLOW_RECON_MS), first_look(found), checker, clean_critic()]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let sent = scan.engine.finding_times();
    assert!(!sent.is_empty(), "no finding reached the engine before the result");
    let recon_ended = time_of(&scan.stubs, "end", 0);
    assert!(sent[0] < recon_ended, "the finding arrived at {} and recon ended at {recon_ended}", sent[0]);
    let checks = scan.stubs.agent_runs().into_iter().filter(|run| run.prompt.contains("Candidate fingerprint: fp-1\n")).count();
    assert_eq!(checks, 1, "one Independent check, not two");
    let findings = json_file(&result, "findings.json");
    assert_eq!(findings[0]["fingerprint"], "fp-1", "{findings}");
}

#[test]
fn a_problem_from_a_place_with_no_unit_is_still_checked_and_the_runner_adds_its_unit() {
    let entries = [recon_entry("src/upload.ts#POST /u", "src/upload.ts", "Access control")];
    let checker = json!({ "when": ["Candidate fingerprint: fp-1\n"], "answer": facts_answer(record("confirmed", "fp-1")) });
    let others = json!({ "when": [HUNTER], "answer": { "units": [hunted_unit("u1", "src/upload.ts", &[])], "candidates": [] } });
    let place = "src/api.ts#marked code";
    let found = json!({ "when": [HUNTER, FIRST_LOOK, place], "answer": five_classes_in("src/api.ts", Some(("u2", "fp-1"))) });
    let marked = "export function run(code) {\n  return eval(code);\n}\n";
    let mut scan = staged(
        &[("src/api.ts", marked), ("src/upload.ts", &numbered_lines())],
        &[recon(&entries, 0), found, others, checker, clean_critic()],
    );

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let added: Vec<Value> = ledger(&result).into_iter().filter(|unit| unit["surface"] == place).collect();
    assert_eq!(added.len(), 1, "{added:?}");
    assert_eq!(added[0]["result_fingerprints"], json!(["fp-1"]));
    assert_eq!(json_file(&result, "findings.json")[0]["verdict"], "confirmed");
}

#[test]
fn only_the_chosen_folders_are_looked_at() {
    let outside = format!("{ROUTE_FILE}{}", numbered_lines());
    let mut scan = staged(
        &[("src/upload.ts", &outside), ("lib/other.ts", ROUTE_FILE)],
        &[recon_rule(&[recon_entry(SURFACE, "src/upload.ts", "Access control")]), first_look(five_classes(None)), clean_critic()],
    );
    scan.job["scopePaths"] = json!(["src"]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let asked = scan.first_looks();
    assert_eq!(asked.len(), 1);
    assert!(!asked[0].prompt.contains("lib/other.ts#GET /a"), "{}", asked[0].prompt);
}

#[test]
fn a_resume_does_not_ask_the_first_look_again() {
    let entries = [recon_entry(SURFACE, "src/upload.ts", "Access control")];
    let mut limited = recon(&entries, 3000);
    limited["fails"] = json!({"api_error_status": 429, "result": "You've hit your 5-hour limit · resets 5:40pm (Pacific/Auckland)"});
    let mut scan = routed(&[limited, first_look(five_classes(None)), clean_critic()]);
    let failed = scan.run();
    assert_eq!(failed["state"], "failed", "{failed}");
    assert_eq!(scan.first_looks().len(), 1);
    let seen = scan.stubs.agent_runs().len();
    scan.stubs.script_agents(&[recon(&entries, 0), first_look(five_classes(None)), clean_critic()]);
    scan.job = {
        let mut job: Value = serde_json::from_str(&job_with_profile("scan_fl2", "standard", PHASES)).unwrap();
        job["resume"] = true.into();
        job["resumesScanId"] = "scan_fl".into();
        job["earlierScanIds"] = json!(["scan_fl"]);
        job
    };

    let result = scan.run_again();

    assert_eq!(result["state"], "succeeded", "{result}");
    let later: Vec<_> = scan.stubs.agent_runs().split_off(seen);
    assert!(later.iter().all(|run| !run.prompt.contains(FIRST_LOOK)), "the first look was asked again");
    assert_eq!(ledger(&result).iter().filter(|unit| unit["agent_id"].as_str().is_some_and(|id| id.starts_with("first-look"))).count(), 1);
}

impl Scan {
    fn run_again(&mut self) -> Value {
        self.engine.queue_job(self.job.to_string());
        self.runner.run(&["run", "--once"], "");
        self.engine.results().pop().unwrap().1
    }
}
