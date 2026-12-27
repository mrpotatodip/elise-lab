use crate::support;

use serde_json::{json, Value};
use support::{
    candidate, clean_critic, facts_answer, hunted_unit, job_with_profile, numbered_lines, recon_entry, recon_rule, Engine, Runner, Stubs,
    CODE,
};

const PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];
const HUNTER: &str = "You are one hunter";
const SLOW_HUNTER_MS: u64 = 8000;

fn record(verdict: &str, fingerprint: &str) -> Value {
    let mut record = json!({
        "verdict": verdict, "fingerprint": fingerprint, "title": "Upload accepts any type", "description": "Any file is stored.",
        "trace": [{"kind": "sink", "label": "File is saved", "file": "src/upload.ts", "line": 1, "scope": "upload", "description": "the write"}],
        "evidence": [{"file": "src/upload.ts", "line": 1, "description": "no check"}]
    });
    if verdict == "rejected" {
        record["claimed_root_cause"] = json!("A cause.");
        record["reason"] = json!("The type is checked.");
        return record;
    }
    let more = json!({
        "root_cause": "No type check.", "intended_behavior": "Only images are stored.",
        "plain": {
            "summary": "Anyone can upload any kind of file.", "who": "Any signed-in user",
            "what_happens": "A user could store files that are not pictures.", "fix": "Only accept picture files."
        },
        "fix_at": 0, "conditions": [],
        "execution": {"attacker_perspective": "a signed-in user", "payloads": ["a text file"], "instructions": ["Upload the file."], "observed_result": "The source writes the file with no type check. Read, not run."},
        "remediation": {"strategy": "Check the type before the write."},
        "severity": {"likelihood": {"score": "high", "reason": "any user"}, "impact": {"score": "high", "reason": "stored content"}, "overall_severity": "high"},
        "confidence": {"score": "medium", "reason": "source only"}
    });
    record.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    record
}

fn big_file() -> String {
    format!("{}{}", numbered_lines(), "export {};\n".repeat(1000))
}

struct Scan {
    engine: Engine,
    runner: Runner,
    stubs: Stubs,
}

fn staged(first_answer: Value, checker: Value) -> Scan {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner.new_flow();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/api.ts", &big_file());
    stubs.repo_file("src/upload.ts", &big_file());
    let recon = recon_rule(&[
        recon_entry("src/api.ts#GET /a", "src/api.ts", "Access control"),
        recon_entry("src/upload.ts#POST /u", "src/upload.ts", "Resource and file handling"),
    ]);
    let first = json!({ "when": [HUNTER, "src/api.ts#GET /a"], "answer": first_answer });
    let slow_answer = json!({ "units": [hunted_unit("u2", "src/upload.ts", &[])], "candidates": [] });
    let slow = json!({ "when": [HUNTER, "src/upload.ts#POST /u"], "answer": slow_answer, "sleepMs": SLOW_HUNTER_MS });
    stubs.script_agents(&[recon, first, slow, clean_critic(), checker]);
    let job = job_with_profile("scan_e", "standard", PHASES);
    engine.queue_job(job);
    Scan { engine, runner, stubs }
}

fn ended_at(stubs: &Stubs, rule: u64) -> u128 {
    let events = stubs.agent_events();
    let run = events.iter().find(|event| event["event"] == "start" && event["rule"] == rule).expect("the rule's run started");
    let end = events.iter().find(|event| event["event"] == "end" && event["pid"] == run["pid"]).expect("the rule's run ended");
    end["at"].as_u64().unwrap().into()
}

fn found_by_the_first_hunter(fingerprint: &str) -> Value {
    json!({ "units": [hunted_unit("u1", "src/api.ts", &[fingerprint])], "candidates": [candidate(fingerprint)] })
}

#[test]
fn a_checked_finding_reaches_the_engine_while_the_hunt_still_runs() {
    let checker = json!({ "when": ["Candidate fingerprint: fp-1\n"], "answer": facts_answer(record("confirmed", "fp-1")) });
    let scan = staged(found_by_the_first_hunter("fp-1"), checker);

    scan.runner.run(&["run", "--once"], "");

    let result = scan.engine.results().remove(0).1;
    assert_eq!(result["state"], "succeeded", "{result}");
    let sent = scan.engine.finding_times();
    assert!(!sent.is_empty(), "no finding reached the engine before the result");
    let hunt_ended = ended_at(&scan.stubs, 2);
    assert!(sent[0] < hunt_ended, "the first finding arrived at {} and the hunt ended at {hunt_ended}", sent[0]);
}

fn started_at(stubs: &Stubs, rule: u64) -> u128 {
    let events = stubs.agent_events();
    let found = events.iter().find(|seen| seen["event"] == "start" && seen["rule"] == rule).expect("the rule's run started");
    found["at"].as_u64().unwrap().into()
}

#[test]
fn a_waiting_early_check_gets_the_next_free_slot_before_the_hunters_still_in_the_queue() {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner.new_flow();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    let files: Vec<String> = (0..8).map(|n| format!("src/p{n}.ts")).collect();
    for file in &files {
        stubs.repo_file(file, &big_file());
    }
    let entries: Vec<Value> =
        files.iter().map(|file| recon_entry(&format!("{file}#POST /u"), file, "Resource and file handling")).collect();
    let checker = json!({ "when": ["Candidate fingerprint: fp-1\n"], "answer": facts_answer(record("confirmed", "fp-1")) });
    let first_answer = json!({ "units": [hunted_unit("u1", &files[0], &["fp-1"])], "candidates": [candidate("fp-1")] });
    let mut rules = vec![recon_rule(&entries), json!({ "when": [HUNTER, files[0]], "answer": first_answer })];
    for (at, file) in files.iter().enumerate().skip(1) {
        let answer = json!({ "units": [hunted_unit(&format!("u{}", at + 1), file, &[])], "candidates": [] });
        rules.push(json!({ "when": [HUNTER, file], "answer": answer, "holdUntilStarted": [10] }));
    }
    rules.extend([clean_critic(), checker]);
    stubs.script_agents(&rules);
    engine.queue_job(job_with_profile("scan_q", "standard", PHASES));

    runner.run(&["run", "--once"], "");

    let result = engine.results().remove(0).1;
    assert_eq!(result["state"], "succeeded", "{result}");
    let checked = started_at(&stubs, 10);
    let first_queued = started_at(&stubs, 7);
    assert!(checked <= first_queued, "the check started at {checked}, after the first queued hunter at {first_queued}");
}

fn budget_of_run(stubs: &Stubs, rule: u64) -> f64 {
    let events = stubs.agent_events();
    let found = events.iter().find(|seen| seen["event"] == "start" && seen["rule"] == rule).expect("the rule's run started");
    found["budget"].as_f64().unwrap()
}

#[test]
fn an_early_check_is_given_money_only_from_the_part_of_the_cap_that_hunt_leaves_for_check() {
    let checker = json!({ "when": ["Candidate fingerprint: fp-1\n"], "answer": facts_answer(record("confirmed", "fp-1")) });
    let scan = staged(found_by_the_first_hunter("fp-1"), checker);

    scan.runner.run(&["run", "--once"], "");

    let result = scan.engine.results().remove(0).1;
    assert_eq!(result["state"], "succeeded", "{result}");
    let budget = budget_of_run(&scan.stubs, 4);
    assert!(budget <= 3.6 + 1e-9, "an early check was given ${budget}, and 30% of the cap of $12 is $3.60");
}

#[test]
fn a_check_that_does_not_fit_in_the_part_for_check_waits_for_the_check_phase() {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner.new_flow();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/api.ts", &big_file());
    stubs.repo_file("src/upload.ts", &big_file());
    let entries = [
        recon_entry("src/api.ts#GET /a", "src/api.ts", "Access control"),
        recon_entry("src/upload.ts#POST /u", "src/upload.ts", "Resource and file handling"),
    ];
    let first = json!({ "when": [HUNTER, "src/api.ts#GET /a"], "answer": found_by_the_first_hunter("fp-1") });
    let second_answer = json!({ "units": [hunted_unit("u2", "src/upload.ts", &["fp-2"])], "candidates": [candidate("fp-2")] });
    let second = json!({ "when": [HUNTER, "src/upload.ts#POST /u"], "answer": second_answer, "holdUntilEnded": [4] });
    let check = |print: &str, cost: f64| json!({ "when": [format!("Candidate fingerprint: {print}\n")], "answer": facts_answer(record("confirmed", print)), "cost": cost });
    stubs.script_agents(&[recon_rule(&entries), first, second, clean_critic(), check("fp-1", 3.3), check("fp-2", 0.0)]);
    engine.queue_job(job_with_profile("scan_fit", "standard", PHASES));

    runner.run(&["run", "--once"], "");

    let result = engine.results().remove(0).1;
    assert_eq!(result["state"], "succeeded", "{result}");
    let hunt_ended = ended_at(&stubs, 3);
    assert!(started_at(&stubs, 5) >= hunt_ended, "the second check started in the hunt, with no money left in the part for check");
    let findings: Vec<Value> = serde_json::from_str(result["files"]["findings.json"].as_str().unwrap()).unwrap();
    let verdicts: Vec<&str> = findings.iter().map(|finding| finding["verdict"].as_str().unwrap()).collect();
    assert_eq!(verdicts, ["confirmed", "confirmed"], "{findings:?}");
}

#[test]
fn candidates_of_one_class_file_and_function_are_checked_once() {
    let same = |print: &str| {
        let mut copy = candidate(print);
        copy["function"] = json!("save");
        copy
    };
    let answer = json!({ "units": [hunted_unit("u1", "src/api.ts", &["fp-1", "fp-2"])], "candidates": [same("fp-1"), same("fp-2")] });
    let checker = json!({ "when": ["Candidate fingerprint: fp-1\n"], "answer": facts_answer(record("confirmed", "fp-1")) });
    let scan = staged(answer, checker);

    scan.runner.run(&["run", "--once"], "");

    let result = scan.engine.results().remove(0).1;
    assert_eq!(result["state"], "succeeded", "{result}");
    let checks = scan.stubs.agent_runs().into_iter().filter(|run| run.prompt.contains("Candidate fingerprint:")).count();
    assert_eq!(checks, 1);
}

#[test]
fn a_rejected_candidate_never_reaches_the_engine() {
    let checker = json!({ "when": ["Candidate fingerprint: fp-1\n"], "answer": facts_answer(record("rejected", "fp-1")) });
    let scan = staged(found_by_the_first_hunter("fp-1"), checker);

    scan.runner.run(&["run", "--once"], "");

    let result = scan.engine.results().remove(0).1;
    assert_eq!(result["state"], "succeeded", "{result}");
    assert!(scan.engine.finding_batches().concat().is_empty(), "{:?}", scan.engine.finding_batches());
}
