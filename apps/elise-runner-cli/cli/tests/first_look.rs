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
        let hunts = self.stubs.agent_runs().into_iter().filter(|run| run.prompt.starts_with(HUNTER));
        hunts.filter(|run| !run.prompt.contains(FIRST_LOOK)).collect()
    }
}

fn held(mut rule: Value, field: &str, others: &[u64]) -> Value {
    rule[field] = json!(others);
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
    let mut scan = routed(&[held(recon_rule(&entries), "holdUntilStarted", &[1]), first_look(five_classes(None)), clean_critic()]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let started = time_of(&scan.stubs, "start", 1);
    let recon_ended = time_of(&scan.stubs, "end", 0);
    assert!(started <= recon_ended, "the first look started at {started}, recon ended at {recon_ended}");
}

fn costing(mut rule: Value, usd: f64) -> Value {
    rule["cost"] = json!(usd);
    rule
}

fn six_places() -> Scan {
    let route_file = format!("{ROUTE_FILE}{}", numbered_lines());
    let names: Vec<String> = (0..6).map(|n| format!("src/f{n}.ts")).collect();
    let files: Vec<(&str, &str)> = names.iter().map(|name| (name.as_str(), route_file.as_str())).collect();
    let entries: Vec<Value> = names.iter().map(|name| recon_entry(&format!("{name}#GET /a"), name, "Access control")).collect();
    let mut rules = vec![costing(held(recon_rule(&entries), "holdUntilStarted", &[1, 2, 3, 4, 5]), 1.0)];
    for name in &names {
        let answer = five_classes_in(name, None);
        let rule = json!({ "when": [HUNTER, FIRST_LOOK, format!("{name}#GET /a")], "answer": answer });
        rules.push(costing(held(rule, "holdUntilStarted", &[0]), 1.0));
    }
    rules.push(clean_critic());
    staged(&files, &rules)
}

#[test]
fn recon_starts_first_with_a_share_of_the_cap_and_all_six_places_are_asked_while_it_runs() {
    let mut scan = six_places();

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let recon_started = time_of(&scan.stubs, "start", 0);
    for place in 1..=6 {
        let ended = time_of(&scan.stubs, "end", place);
        assert!(recon_started <= ended, "a first look ended at {ended} before recon started at {recon_started}");
    }
    let events = scan.stubs.agent_events();
    let recon = events.iter().find(|seen| seen["event"] == "start" && seen["rule"] == 0).unwrap();
    let budget = recon["budget"].as_f64().unwrap();
    assert!((2.0..=3.0).contains(&budget), "recon was given ${budget} of a cap of $12");
    assert_eq!(scan.first_looks().len(), 6);
}

#[test]
fn each_phase_reports_what_its_own_runs_spent_the_first_look_in_hunt_and_the_early_check_in_check() {
    let entries = [recon_entry(SURFACE, "src/upload.ts", "Access control")];
    let recon = costing(held(recon_rule(&entries), "holdUntilEnded", &[1, 2]), 1.0);
    let look = costing(first_look(five_classes(Some(("u2", "fp-1")))), 2.0);
    let checker = costing(json!({ "when": ["Candidate fingerprint: fp-1\n"], "answer": facts_answer(record("confirmed", "fp-1")) }), 0.5);
    let scan = routed(&[recon, look, checker, clean_critic()]);
    scan.engine.queue_job(scan.job.to_string());

    let output = scan.runner.run(&["run", "--once", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let events: Vec<Value> = output.stdout.lines().map(|line| serde_json::from_str(line).unwrap()).collect();
    let ended: Vec<(&str, f64, f64)> = events
        .iter()
        .filter(|event| event["event"] == "phase_finished")
        .map(|event| (event["phase"].as_str().unwrap(), event["costUsd"].as_f64().unwrap(), event["poolLeftUsd"].as_f64().unwrap()))
        .collect();
    assert_eq!(ended, [("recon", 1.0, 8.5), ("hunt", 2.0, 8.5), ("check", 0.5, 8.5), ("report", 0.0, 8.5)]);
}

#[test]
fn a_first_look_answer_the_ledger_check_refuses_is_named_and_does_not_cost_the_other_places_their_answers() {
    let colon = "src/a:b.ts";
    let place = format!("{colon}#marked code");
    let entries = [recon_entry(SURFACE, "src/upload.ts", "Access control")];
    let bad = json!({ "when": [HUNTER, FIRST_LOOK, place], "answer": five_classes_in(colon, Some(("u2", "fp-1"))) });
    let checker = json!({ "when": ["Candidate fingerprint: fp-1\n"], "answer": facts_answer(record("confirmed", "fp-1")) });
    let marked = "export function run(code) {\n  return eval(code);\n}\n";
    let route_file = format!("{ROUTE_FILE}{}", numbered_lines());
    let mut scan = staged(
        &[("src/upload.ts", &route_file), (colon, marked)],
        &[recon_rule(&entries), first_look(five_classes(None)), bad, checker, clean_critic()],
    );

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let owners: Vec<String> = ledger(&result).iter().map(|unit| unit["agent_id"].as_str().unwrap_or_default().to_string()).collect();
    assert!(owners.iter().any(|owner| owner.starts_with("first-look")), "the good answer was dropped with the refused one: {owners:?}");
    let refused = json_file(&result, "run-metadata.json")["refused_items"].to_string();
    assert!(refused.contains("First look") && refused.contains(&place), "the refused answer is not named: {refused}");
}

#[test]
fn a_problem_a_person_decided_reaches_the_first_look_prompt() {
    let entries = [recon_entry(SURFACE, "src/upload.ts", "Access control")];
    let mut scan = routed(&[recon_rule(&entries), first_look(five_classes(None)), clean_critic()]);
    let problem =
        json!({"problems": [{"fingerprint": "fp-old", "title": "A person accepted this one", "class": "x", "file": "src/upload.ts"}]});
    scan.job["handoverFiles"] = json!([{"name": "decided-problems.json", "content": problem.to_string()}]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let asked = scan.first_looks();
    assert_eq!(asked.len(), 1);
    assert!(asked[0].prompt.contains("A person accepted this one"), "{}", asked[0].prompt);
}

#[test]
fn a_first_look_that_needs_more_code_gets_one_more_run_that_may_read_files() {
    const NO_FILES: &str = "You have no tool to open files";
    const MORE_CODE: &str = "The earlier run asked for more code";
    let entries = [recon_entry(SURFACE, "src/upload.ts", "Access control")];
    let more = json!({ "needs_more_code": { "reason": "the guard is in another file" } });
    let rules = [
        recon_rule(&entries),
        json!({ "when": [HUNTER, FIRST_LOOK, MORE_CODE], "answer": five_classes(None) }),
        json!({ "when": [HUNTER, FIRST_LOOK, NO_FILES], "answer": more }),
        clean_critic(),
    ];
    let mut scan = routed(&rules);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let tools: Vec<String> = scan.first_looks().iter().map(|run| run.value_of("--tools").unwrap_or("none").to_string()).collect();
    assert_eq!(tools, ["", "Read,Glob,Grep"]);
    assert!(scan.first_looks()[1].prompt.contains("the guard is in another file"));
    assert!(ledger(&result).iter().any(|unit| unit["agent_id"].as_str().is_some_and(|id| id.starts_with("first-look"))));
}

#[test]
fn a_zip_repo_gets_a_first_look_like_a_git_repo() {
    let entries = [recon_entry(SURFACE, "src/upload.ts", "Access control")];
    let route_file = format!("{ROUTE_FILE}{}", numbered_lines());
    let mut scan = staged(&[], &[recon_rule(&entries), first_look(five_classes(None)), clean_critic()]);
    scan.engine.serve_archive("scan_zip", support::zip_of(&[("app/src/upload.ts", &route_file)]));
    scan.job = serde_json::from_str(&support::archive_job("scan_zip", "My app", PHASES)).unwrap();

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let asked = scan.first_looks();
    assert_eq!(asked.len(), 1);
    assert!(asked[0].prompt.contains("app.get('/a', handler);"), "{}", asked[0].prompt);
}

#[cfg(unix)]
#[test]
fn stopping_the_scan_stops_the_first_look_runs_with_recon() {
    let entries = [recon_entry(SURFACE, "src/upload.ts", "Access control")];
    let waiting = |mut rule: Value| {
        rule["wait"] = json!(true);
        rule
    };
    let scan = routed(&[waiting(recon_rule(&entries)), waiting(first_look(five_classes(None))), clean_critic()]);
    scan.engine.queue_job(scan.job.to_string());
    let running = scan.runner.start(&["run", "--once"]);
    let pids = scan.stubs.waiting_agents(2);

    running.signal("INT");
    running.finish();

    for pid in pids {
        assert!(support::until(|| !support::alive(pid)), "stub {pid} still runs");
    }
    assert_eq!(scan.engine.results().remove(0).1["state"], "failed");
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
    let mut scan = routed(&[recon_rule(&entries), first_look(five_classes(None)), hunter, clean_critic()]);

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
    let mut scan = routed(&[recon_rule(&entries), first_look(five_classes(None)), clean_critic()]);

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
    let mut slow_recon = recon_rule(&entries);
    slow_recon["sleepMs"] = json!(SLOW_RECON_MS);
    let mut scan = routed(&[slow_recon, first_look(found), checker, clean_critic()]);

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
        &[recon_rule(&entries), found, others, checker, clean_critic()],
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
    let mut limited = held(recon_rule(&entries), "holdUntilEnded", &[1]);
    limited["fails"] = json!({"api_error_status": 429, "result": "You've hit your 5-hour limit · resets 5:40pm (Pacific/Auckland)"});
    let mut scan = routed(&[limited, first_look(five_classes(None)), clean_critic()]);
    let failed = scan.run();
    assert_eq!(failed["state"], "failed", "{failed}");
    assert_eq!(scan.first_looks().len(), 1);
    let seen = scan.stubs.agent_runs().len();
    scan.stubs.script_agents(&[recon_rule(&entries), first_look(five_classes(None)), clean_critic()]);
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
