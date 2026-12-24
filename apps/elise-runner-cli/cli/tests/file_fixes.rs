use crate::support;

use support::{job_with_profile, Engine, Runner, Stubs, CODE};

fn checked(check: &str) -> (Engine, Runner, Stubs) {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    let check = format!("phase=check real=1 {check} cost=1");
    engine.queue_job(job_with_profile(
        "scan_f",
        "standard",
        ["phase=recon list=ok cost=1", "phase=hunt cost=1", &check, "phase=report cost=1"],
    ));
    runner.run(&["run", "--once"], "");
    (engine, runner, stubs)
}

fn json_file(result: &serde_json::Value, name: &str) -> serde_json::Value {
    serde_json::from_str(result["files"][name].as_str().unwrap()).unwrap()
}

#[test]
fn findings_out_of_order_or_copied_exactly_pass_without_a_repair_run() {
    for findings in ["unsorted", "copied"] {
        let (engine, _runner, stubs) = checked(&format!("findings={findings}"));

        let (_, result) = &engine.results()[0];
        assert_eq!(result["state"], "succeeded", "{findings}: {result}");
        assert!(stubs.repair_prompt().is_empty(), "{findings}: {}", stubs.repair_prompt());
        let records = json_file(result, "findings.json");
        let records = records.as_array().unwrap();
        let titles: Vec<_> = records.iter().map(|record| (record["fingerprint"].as_str(), record["title"].as_str())).collect();
        assert_eq!(titles, [(Some("fp-a"), Some("first")), (Some("fp-b"), Some("second"))], "{findings}");
        assert_eq!(records[0]["trace"][0]["line"], 3, "{findings}");
    }
}

#[test]
fn two_different_records_with_one_fingerprint_still_go_to_the_repair_run() {
    let (engine, _runner, stubs) = checked("findings=clashing");

    assert!(stubs.repair_prompt().contains("duplicate"), "{}", stubs.repair_prompt());
    assert_eq!(engine.results()[0].1["state"], "failed", "the stub's repair run changes nothing");
}

#[test]
fn a_partial_scan_keeps_findings_that_were_only_out_of_order() {
    let (engine, _runner, _stubs) = checked("findings=unsorted stop=limit");

    let (_, result) = &engine.results()[0];
    assert!(result["files"]["REPORT.md"].as_str().unwrap().starts_with("PARTIAL:"), "{result}");
    assert_eq!(json_file(result, "findings.json")[0]["fingerprint"], "fp-a");
}

const TRUE_COMMIT: &str = "0123456789abcdef0123456789abcdef01234567";

#[test]
fn the_scans_details_carry_the_cloned_commit_the_profile_and_the_scope_and_keep_the_agents_records() {
    for details in ["details=wrong", "details=none"] {
        let engine = Engine::start();
        let mut runner = Runner::new(&engine);
        assert_eq!(runner.run(&["pair", CODE, "--yes"], "").code, 0);
        runner.stub_tools(&["claude", "node"]);
        let check = format!("phase=check {details}");
        let mut job: serde_json::Value =
            serde_json::from_str(&job_with_profile("scan_d", "standard", ["phase=recon", "phase=hunt", &check, "phase=report"])).unwrap();
        job["scopePaths"] = serde_json::json!(["src"]);
        engine.queue_job(job.to_string());

        runner.run(&["run", "--once"], "");

        let (_, result) = &engine.results()[0];
        assert_eq!(result["state"], "succeeded", "{details}: {result}");
        let metadata = json_file(result, "run-metadata.json");
        assert_eq!(metadata["source_ref"], TRUE_COMMIT, "{details}");
        assert_eq!(metadata["commit"], TRUE_COMMIT, "{details}");
        assert_eq!(metadata["profile"], "standard", "{details}");
        assert_eq!(metadata["scope_paths"], serde_json::json!(["src"]), "{details}");
        if details == "details=wrong" {
            assert_eq!(metadata["critic_passes"], serde_json::json!([{"wave": 1, "accepted": 0}]));
            assert_eq!(metadata["final_verifiers"], serde_json::json!([{"fingerprint": "fp-a", "agent_id": "verifier-2"}]));
            assert_eq!(metadata["run_status"], "incomplete");
            assert_eq!(metadata["incomplete_reason"], "verification_unavailable");
        }
    }
}

#[test]
fn details_the_agent_left_unreadable_are_sent_as_written() {
    let (engine, _runner, _stubs) = checked("details=broken");

    assert_eq!(engine.results()[0].1["files"]["run-metadata.json"], "{\"run_status\": \"incomplete\",\n");
}
