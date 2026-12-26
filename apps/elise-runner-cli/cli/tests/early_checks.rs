use crate::support;

use serde_json::{json, Value};
use support::{
    candidate, clean_critic, facts_answer, hunted_unit, job_with_profile, numbered_lines, recon_entry, recon_rule, Engine, Runner, Stubs,
    CODE,
};

const PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];
const HUNTER: &str = "You are one hunter";
const SLOW_HUNTER_MS: u64 = 8000;

pub(crate) fn record(verdict: &str, fingerprint: &str) -> Value {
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
    stubs.repo_file("src/api.ts", "export const users = 1;\n");
    stubs.repo_file("src/upload.ts", &numbered_lines());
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

fn end_of_the_slow_hunter(stubs: &Stubs) -> u128 {
    let events = stubs.agent_events();
    let slow = events.iter().find(|event| event["event"] == "start" && event["rule"] == 2).expect("the slow hunter started");
    let end = events.iter().find(|event| event["event"] == "end" && event["pid"] == slow["pid"]).expect("the slow hunter ended");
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
    let hunt_ended = end_of_the_slow_hunter(&scan.stubs);
    assert!(sent[0] < hunt_ended, "the first finding arrived at {} and the hunt ended at {hunt_ended}", sent[0]);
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
