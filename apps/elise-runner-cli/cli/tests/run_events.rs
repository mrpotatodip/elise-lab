use crate::support;

use serde_json::Value;
use support::{job, Engine, Output, Runner, CODE};
#[cfg(unix)]
use support::{run_a_cross_check, run_a_cross_check_answered};

fn paired(engine: &Engine) -> Runner {
    let runner = Runner::new(engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner
}

fn events_of(output: &Output) -> Vec<Value> {
    output
        .stdout
        .lines()
        .map(|line| {
            let event: Value = serde_json::from_str(line).unwrap_or_else(|why| panic!("not a JSON line ({why}): {line}"));
            assert_eq!(event["schemaVersion"], 1, "{event}");
            assert!(event["event"].as_str().is_some(), "{event}");
            assert!(event["scanId"].as_str().is_some(), "{event}");
            assert!(event["at"].as_str().is_some_and(|at| at.ends_with('Z') && at.contains('T')), "{event}");
            event
        })
        .collect()
}

fn names(events: &[Value]) -> Vec<String> {
    events
        .iter()
        .map(|event| match event["phase"].as_str() {
            Some(phase) => format!("{} {phase}", event["event"].as_str().unwrap()),
            None => event["event"].as_str().unwrap().to_string(),
        })
        .collect()
}

#[test]
fn a_succeeded_scan_prints_its_events_in_order_with_prose_on_stderr_and_no_model_content() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    runner.stub_tools(&["claude", "node"]);
    engine.queue_job(job("scan_1", ["phase=recon cost=1.5", "phase=hunt", "phase=check live=detail", "phase=report"]));

    let output = runner.run(&["run", "--once", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let events = events_of(&output);
    assert_eq!(
        names(&events),
        [
            "claimed",
            "phase_started recon",
            "phase_finished recon",
            "phase_started hunt",
            "phase_finished hunt",
            "phase_started check",
            "finding",
            "phase_finished check",
            "phase_started report",
            "phase_finished report",
            "result",
        ]
    );
    assert_eq!(events[0]["repo"], "acme/widgets");
    assert_eq!(events[2]["costUsd"], 1.5);
    assert_eq!(events[2]["poolLeftUsd"], 10.5);
    let finding = &events[6];
    assert_eq!(finding["fingerprint"], "fp-detail");
    assert_eq!(finding["verdict"], "confirmed");
    assert_eq!(finding["severity"], "high");
    let result = events.last().unwrap();
    assert_eq!((result["state"].as_str(), result["sent"].as_bool()), (Some("succeeded"), Some(true)), "{result}");
    assert!(!output.stdout.contains("MODEL-WORDS"), "model content in the events:\n{}", output.stdout);
    assert!(output.stderr.contains("[acme/widgets scan_1] Scan succeeded."), "{}", output.stderr);
}

#[test]
fn a_failed_scan_ends_its_events_with_a_failed_result_and_exits_with_code_1() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    runner.stub_tools(&["claude", "node"]);
    engine.queue_job(job("scan_2", ["phase=recon cost=1", "phase=hunt stop=crash", "phase=check", "phase=report"]));

    let output = runner.run(&["run", "--once", "--json"], "");

    assert_eq!(output.code, 1, "{}{}", output.stdout, output.stderr);
    let events = events_of(&output);
    assert_eq!(
        names(&events),
        ["claimed", "phase_started recon", "phase_finished recon", "phase_started hunt", "phase_finished hunt", "result"]
    );
    let result = events.last().unwrap();
    assert_eq!((result["state"].as_str(), result["sent"].as_bool()), (Some("failed"), Some(true)), "{result}");
    assert!(result.get("message").is_none() && result.get("error").is_none(), "{result}");
}

#[cfg(unix)]
#[test]
fn a_scan_stopped_from_elise_ends_its_events_with_stopped_and_exits_with_code_7() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    let stubs = runner.stub_tools(&["claude", "node"]);
    engine.queue_job(job("scan_3", ["phase=recon cost=1", "phase=hunt stop=wait", "phase=check", "phase=report"]));
    let running = runner.start(&["run", "--once", "--json"]);
    stubs.waiting_agent();

    engine.cancel_job("scan_3");
    let output = running.finish();

    assert_eq!(output.code, 7, "{}{}", output.stdout, output.stderr);
    let events = events_of(&output);
    assert_eq!(
        names(&events),
        ["claimed", "phase_started recon", "phase_finished recon", "phase_started hunt", "phase_finished hunt", "stopped"]
    );
    let work = stubs.work_folder("scan_3");
    assert_eq!(events.last().unwrap()["workFolder"], work.display().to_string());
    let results = engine.results();
    assert_eq!(results.len(), 1, "what the stopped Scan spent is sent");
    let sent = results[0].1.as_object().unwrap();
    assert_eq!((sent["state"].as_str(), sent["usage"][0]["phase"].as_str()), (Some("failed"), Some("recon")), "{sent:?}");
    assert_eq!(sent["usage"][0]["agentRuns"][0]["costUsd"], 1.0, "{sent:?}");
    assert!(sent["files"].as_object().unwrap().is_empty() && sent["agentLog"].is_null() && sent["checkout"].is_null(), "{sent:?}");
}

#[test]
fn run_once_with_nothing_to_claim_prints_one_failure_object_and_exits_with_code_6() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    runner.stub_tools(&["claude", "node"]);

    let output = runner.run(&["run", "--once", "--json"], "");

    assert_eq!(output.code, 6, "{}{}", output.stdout, output.stderr);
    let body: Value =
        serde_json::from_str(output.stdout.trim()).unwrap_or_else(|why| panic!("not one JSON object ({why}): {}", output.stdout));
    assert_eq!((body["ok"].as_bool(), body["exitCode"].as_i64()), (Some(false), Some(6)), "{body}");
    assert_eq!(body["error"]["code"], "nothing_to_claim");
    assert!(body["error"]["next"].as_str().is_some() && body["schemaVersion"] == 1, "{body}");
    assert!(output.stderr.contains("Nothing to claim."), "{}", output.stderr);
}

#[test]
fn run_on_an_unpaired_computer_prints_one_failure_object_and_exits_with_code_3() {
    let engine = Engine::start();
    let runner = Runner::new(&engine);

    let output = runner.run(&["run", "--once", "--json"], "");

    assert_eq!(output.code, 3, "{}{}", output.stdout, output.stderr);
    let body: Value =
        serde_json::from_str(output.stdout.trim()).unwrap_or_else(|why| panic!("not one JSON object ({why}): {}", output.stdout));
    assert_eq!((body["ok"].as_bool(), body["error"]["code"].as_str()), (Some(false), Some("unpaired")), "{body}");
}

#[test]
fn findings_still_print_when_the_engine_refuses_the_live_upload_with_a_conflict() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    runner.stub_tools(&["claude", "node"]);
    engine.answer_findings_with(409);
    engine.queue_job(job("scan_2", ["phase=recon", "phase=hunt", "phase=check live=spread", "phase=report"]));

    let output = runner.run(&["run", "--once", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let found = events_of(&output).iter().filter(|event| event["event"] == "finding").count();
    assert_eq!(found, 3, "{}", output.stdout);
}

#[cfg(unix)]
#[test]
fn a_succeeded_cross_check_counts_what_was_sent_judged_and_left_out() {
    let cite = serde_json::json!([{ "repoId": "api", "file": "src/api.ts", "line": 1 }]);
    let output = run_a_cross_check(
        &["run", "--once", "--json"],
        serde_json::json!({ "verdicts": [
            { "repoId": "web", "fingerprint": "fp-1", "verdict": "mitigated", "citations": cite },
            { "repoId": "web", "fingerprint": "fp-2", "verdict": "unverified" },
            { "repoId": "web", "fingerprint": "invented", "verdict": "unverified" }
        ] }),
    );

    let result = events_of(&output).pop().unwrap();
    assert_eq!(
        result["crossCheck"],
        serde_json::json!({
            "findingsSent": 3,
            "findingsJudged": 2,
            "findingsWithoutVerdict": 1,
            "verdicts": { "confirmed": 0, "mitigated": 1, "unverified": 1 },
            "leftOut": [{ "reason": "named a Finding the job did not hold", "count": 1 }],
            "stored": 2,
            "downgraded": 0,
            "dropped": 0
        }),
        "{result}"
    );
    let told = "Findings sent to the agent: 3. Judged: 2 (0 confirmed, 1 mitigated, 1 unverified). No verdict from the agent: 1. Judgments left out: 1 (1 named a Finding the job did not hold). Verdicts stored by Elise: 2. Downgraded to unverified: 0. Dropped: 0.";
    assert!(output.stderr.contains(told), "{}", output.stderr);
}

#[cfg(unix)]
#[test]
fn a_cross_check_that_judged_nothing_says_so_in_plain_output() {
    let output = run_a_cross_check(&["run", "--once"], serde_json::json!({ "verdicts": [] }));

    assert!(output.stdout.contains("Cross-check succeeded."), "{}", output.stdout);
    assert!(output.stdout.contains("Warning: the agent judged none of the Findings"), "{}", output.stdout);
}

#[cfg(unix)]
fn one_unverified() -> serde_json::Value {
    serde_json::json!({ "verdicts": [{ "repoId": "web", "fingerprint": "fp-1", "verdict": "unverified" }] })
}

#[cfg(unix)]
#[test]
fn a_cross_check_tells_what_elise_stored_and_warns_when_that_is_nothing() {
    let reply = r#"{"data":{"recorded":true,"stored":0,"downgraded":0,"dropped":1},"error":null}"#;
    let output = run_a_cross_check_answered(&["run", "--once", "--json"], one_unverified(), Some((200, reply)));

    let result = events_of(&output).pop().unwrap();
    let tally = &result["crossCheck"];
    assert_eq!(
        (&tally["stored"], &tally["downgraded"], &tally["dropped"], &tally["findingsWithoutVerdict"]),
        (&Value::from(0), &Value::from(0), &Value::from(1), &Value::from(2)),
        "{result}"
    );
    assert!(output.stderr.contains("No verdict from the agent: 2."), "{}", output.stderr);
    assert!(output.stderr.contains("Warning: Elise stored none of the verdicts."), "{}", output.stderr);
}

#[cfg(unix)]
#[test]
fn a_reply_that_cannot_be_read_does_not_fail_a_sent_cross_check() {
    let output = run_a_cross_check_answered(&["run", "--once", "--json"], one_unverified(), Some((200, "not json")));

    let result = events_of(&output).pop().unwrap();
    assert_eq!((result["state"].as_str(), result["sent"].as_bool()), (Some("succeeded"), Some(true)), "{result}");
    assert_eq!(result["crossCheck"]["findingsJudged"], 1, "{result}");
    assert!(result["crossCheck"].get("stored").is_none(), "{result}");
}

#[cfg(unix)]
#[test]
fn a_cross_check_that_could_not_be_sent_keeps_its_counts() {
    let output = run_a_cross_check_answered(&["run", "--once", "--json"], one_unverified(), Some((409, "")));

    let result = events_of(&output).pop().unwrap();
    assert_eq!((result["state"].as_str(), result["crossCheck"]["findingsJudged"].as_u64()), (Some("failed"), Some(1)), "{result}");
    assert!(output.stderr.contains("Cross-check failed: The result could not be sent to Elise."), "{}", output.stderr);
}

#[cfg(unix)]
#[test]
fn a_failed_cross_check_is_not_called_a_scan() {
    let output = run_a_cross_check_answered(&["run", "--once"], serde_json::json!({ "verdicts": "none" }), None);

    assert!(output.stdout.contains("Cross-check failed: The agent's answer is not a list"), "{}", output.stdout);
    assert!(!output.stdout.contains("Scan failed"), "{}", output.stdout);
}

#[cfg(unix)]
#[test]
fn a_cross_check_whose_judgments_were_all_rejected_points_to_the_reasons() {
    let answer = serde_json::json!({ "verdicts": [{ "repoId": "web", "fingerprint": "invented", "verdict": "unverified" }] });
    let output = run_a_cross_check(&["run", "--once"], answer);

    assert!(output.stdout.contains("judgments were all rejected"), "{}", output.stdout);
    assert!(!output.stdout.contains("The agent skips"), "{}", output.stdout);
}
