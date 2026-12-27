use crate::support;

use serde_json::{json, Value};
use support::{
    apart_rule, candidate, clean_critic, facts_answer, hunted_unit, job_with_profile, numbered_lines, recon_entry, recon_rule, Engine,
    Runner, Stubs, CODE,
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
        record["trace"][0].as_object_mut().unwrap().remove("label");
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

fn with_files(files: &[&str], text: &str) -> Scan {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner.new_flow();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    for file in files {
        stubs.repo_file(file, text);
    }
    Scan { engine, runner, stubs }
}

fn json_file(result: &Value, name: &str) -> Value {
    serde_json::from_str(result["files"][name].as_str().unwrap_or_else(|| panic!("no {name}: {result}"))).unwrap()
}

fn staged(first_answer: Value, checker: Value) -> Scan {
    let scan = with_files(&["src/api.ts", "src/upload.ts"], &big_file());
    let recon = recon_rule(&[
        recon_entry("src/api.ts#GET /a", "src/api.ts", "Access control"),
        recon_entry("src/upload.ts#POST /u", "src/upload.ts", "Resource and file handling"),
    ]);
    let first = json!({ "when": [HUNTER, "src/api.ts#GET /a"], "answer": first_answer });
    let slow_answer = json!({ "units": [hunted_unit("u2", "src/upload.ts", &[])], "candidates": [] });
    let slow = json!({ "when": [HUNTER, "src/upload.ts#POST /u"], "answer": slow_answer, "sleepMs": SLOW_HUNTER_MS });
    scan.stubs.script_agents(&[recon, first, slow, clean_critic(), checker]);
    scan.engine.queue_job(job_with_profile("scan_e", "standard", PHASES));
    scan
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
    let files: Vec<String> = (0..8).map(|n| format!("src/p{n}.ts")).collect();
    let Scan { engine, runner, stubs } = with_files(&files.iter().map(String::as_str).collect::<Vec<_>>(), &big_file());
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
    let Scan { engine, runner, stubs } = with_files(&["src/api.ts", "src/upload.ts"], &big_file());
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
fn close_candidates_are_compared_once_while_the_critic_still_reads() {
    let Scan { engine, runner, stubs } = with_files(&["src/api.ts", "src/upload.ts"], &numbered_lines());
    let mut slow_critic = clean_critic();
    slow_critic["holdUntilEnded"] = json!([3]);
    let found =
        json!({ "units": [hunted_unit("u1", "src/upload.ts", &["fp-1", "fp-2"])], "candidates": [candidate("fp-1"), candidate("fp-2")] });
    let check =
        |print: &str| json!({ "when": [format!("Candidate fingerprint: {print}\n")], "answer": facts_answer(record("rejected", print)) });
    stubs.script_agents(&[
        recon_rule(&[recon_entry("src/upload.ts#POST /u", "src/upload.ts", "Access control")]),
        json!({ "when": [HUNTER], "answer": found }),
        slow_critic,
        apart_rule(&["fp-1", "fp-2"]),
        check("fp-1"),
        check("fp-2"),
    ]);
    engine.queue_job(job_with_profile("scan_m", "standard", PHASES));

    runner.run(&["run", "--once"], "");

    let result = engine.results().remove(0).1;
    assert_eq!(result["state"], "succeeded", "{result}");
    assert!(started_at(&stubs, 3) < ended_at(&stubs, 2), "the merge run waited for the critic");
    let compared = stubs.agent_events().iter().filter(|event| event["event"] == "start" && event["rule"] == 3).count();
    assert_eq!(compared, 1, "the check phase uses the kept answer");
}

const LEAD_READER: &str = "You are the first reader";
const CANDIDATE: &str = "Candidate fingerprint:";
const LEAD_FILES: [&str; 3] = ["src/api.ts", "src/upload.ts", "src/no-unit.ts"];

fn lead(fingerprint: &str, file: &str) -> Value {
    json!({ "fingerprint": fingerprint, "class": "injection", "file": file, "line": 1, "quote": "line1 = 1", "why": "Any type is stored" })
}

fn record_in(file: &str, verdict: &str, fingerprint: &str) -> Value {
    let mut record = record(verdict, fingerprint);
    record["trace"][0]["file"] = json!(file);
    record["evidence"][0]["file"] = json!(file);
    record
}

#[test]
fn a_finding_from_a_lead_reaches_the_engine_while_recon_still_runs_and_has_its_place_in_the_ledger() {
    let Scan { engine, runner, stubs } = with_files(&LEAD_FILES, &numbered_lines());
    let mut slow_recon = recon_rule(&[recon_entry("src/api.ts#GET /a", "src/api.ts", "Access control")]);
    slow_recon["sleepMs"] = json!(5000);
    stubs.script_agents(&[
        slow_recon,
        json!({ "when": [LEAD_READER, "## src/no-unit.ts"], "answer": { "leads": [lead("fp-1", "src/no-unit.ts")] } }),
        json!({ "when": ["Candidate fingerprint: fp-1\n", "export const line1 = 1;"], "answer": facts_answer(record_in("src/no-unit.ts", "confirmed", "fp-1")) }),
        json!({ "when": [HUNTER], "answer": { "units": [hunted_unit("u1", "src/api.ts", &[])], "candidates": [] } }),
        clean_critic(),
    ]);
    engine.queue_job(job_with_profile("scan_l", "standard", PHASES));

    runner.run(&["run", "--once"], "");

    let result = engine.results().remove(0).1;
    assert_eq!(result["state"], "succeeded", "{result}");
    let sent = engine.finding_times();
    let recon_ended = ended_at(&stubs, 0);
    assert!(sent.first().is_some_and(|at| *at < recon_ended), "sent at {sent:?}, recon ended at {recon_ended}");
    let ledger = json_file(&result, "coverage-ledger.json");
    let holder = ledger.as_array().unwrap().iter().find(|unit| unit["result_fingerprints"] == json!(["fp-1"]));
    let holder = holder.unwrap_or_else(|| panic!("{ledger}"));
    assert_eq!((holder["surface"].as_str(), holder["status"].as_str()), (Some("src/no-unit.ts"), Some("candidate")));
    assert_eq!(holder["agent_id"], "lead-1");
    assert!(result["files"]["early-checks.json"].is_null(), "the Runner's own notes are not sent");
}

#[test]
fn a_rejected_lead_a_decided_one_and_one_with_no_code_leave_no_covered_place_behind() {
    let Scan { engine, runner, stubs } = with_files(&LEAD_FILES, &numbered_lines());
    let leads = [lead("fp-1", "src/no-unit.ts"), lead("fp-decided", "src/upload.ts"), lead("fp-gone", "src/gone.ts")];
    stubs.script_agents(&[
        recon_rule(&[recon_entry("src/api.ts#GET /a", "src/api.ts", "Access control")]),
        json!({ "when": [LEAD_READER], "answer": { "leads": leads } }),
        json!({ "when": ["Candidate fingerprint: fp-1\n"], "answer": facts_answer(record_in("src/no-unit.ts", "rejected", "fp-1")) }),
        json!({ "when": [HUNTER], "answer": { "units": [hunted_unit("u1", "src/api.ts", &[])], "candidates": [] } }),
        clean_critic(),
    ]);
    let mut job: Value = serde_json::from_str(&job_with_profile("scan_r", "standard", PHASES)).unwrap();
    let decided = json!({ "problems": [{ "fingerprint": "fp-decided", "title": "Known", "status": "false_positive" }] });
    job["handoverFiles"] = json!([{ "name": "decided-problems.json", "content": decided.to_string() }]);
    engine.queue_job(job.to_string());

    runner.run(&["run", "--once"], "");

    let result = engine.results().remove(0).1;
    assert_eq!(result["state"], "succeeded", "{result}");
    let checked: Vec<String> = stubs.agent_runs().into_iter().map(|run| run.prompt).filter(|prompt| prompt.contains(CANDIDATE)).collect();
    assert_eq!(checked.len(), 1, "a problem a person decided about is not checked again");
    let surfaces: Vec<Value> =
        json_file(&result, "coverage-ledger.json").as_array().unwrap().iter().map(|unit| unit["surface"].clone()).collect();
    assert_eq!(surfaces, ["src/api.ts#GET /a"], "nobody hunted the file of the rejected lead");
    let metadata = json_file(&result, "run-metadata.json");
    assert_eq!(metadata["run_status"], "complete");
    assert!(metadata["leads_left_out"][0].as_str().unwrap().contains("src/gone.ts"), "{metadata}");
}

#[test]
fn a_second_place_a_hunter_finds_under_the_id_of_a_lead_is_checked_too() {
    let Scan { engine, runner, stubs } = with_files(&LEAD_FILES, &numbered_lines());
    let again = json!([lead("fp-1", "src/upload.ts"), lead("fp-1", "src/no-unit.ts")]);
    stubs.script_agents(&[
        recon_rule(&[recon_entry("src/upload.ts#POST /u", "src/upload.ts", "Access control")]),
        json!({ "when": [LEAD_READER], "answer": { "leads": [lead("fp-1", "src/no-unit.ts")] } }),
        json!({ "when": ["Candidate fingerprint: fp-1\n", "The file of the lead, src/no-unit.ts"], "answer": facts_answer(record_in("src/no-unit.ts", "rejected", "fp-1")) }),
        json!({ "when": ["Candidate fingerprint: fp-1\n", "The file of the lead, src/upload.ts"], "answer": facts_answer(record("confirmed", "fp-1")) }),
        json!({ "when": [HUNTER], "answer": { "units": [hunted_unit("u1", "src/upload.ts", &["fp-1"])], "candidates": again } }),
        clean_critic(),
    ]);
    engine.queue_job(job_with_profile("scan_2", "standard", PHASES));

    runner.run(&["run", "--once"], "");

    let result = engine.results().remove(0).1;
    assert_eq!(result["state"], "succeeded", "{result}");
    let findings = json_file(&result, "findings.json");
    assert_eq!(findings.as_array().unwrap().len(), 1, "{findings}");
    assert_eq!((&findings[0]["verdict"], &findings[0]["trace"][0]["file"]), (&json!("confirmed"), &json!("src/upload.ts")));
    let checks = stubs.agent_runs().iter().filter(|run| run.prompt.contains(CANDIDATE)).count();
    assert_eq!(checks, 2, "each place is checked once");
}

#[test]
fn leads_that_are_all_wrong_are_asked_for_once_more() {
    let Scan { engine, runner, stubs } = with_files(&LEAD_FILES, &numbered_lines());
    stubs.script_agents(&[
        recon_rule(&[recon_entry("src/api.ts#GET /a", "src/api.ts", "Access control")]),
        json!({ "when": [LEAD_READER, "was refused", "src/gone.ts"], "answer": { "leads": [] } }),
        json!({ "when": [LEAD_READER], "answer": { "leads": [lead("fp-gone", "src/gone.ts")] } }),
        json!({ "when": [HUNTER], "answer": { "units": [hunted_unit("u1", "src/api.ts", &[])], "candidates": [] } }),
        clean_critic(),
    ]);
    engine.queue_job(job_with_profile("scan_a", "standard", PHASES));

    runner.run(&["run", "--once"], "");

    let result = engine.results().remove(0).1;
    assert_eq!(result["state"], "succeeded", "{result}");
    let readers = stubs.agent_runs().iter().filter(|run| run.prompt.starts_with(LEAD_READER)).count();
    assert_eq!(readers, 2);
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
