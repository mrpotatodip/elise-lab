mod support;

use support::{job_with_profile, Engine, Runner, Stubs, CODE};

const NEW_FLOW: &str = r#"{"newScanFlow":true}"#;

fn scan(settings: Option<&str>, phases: [&str; 4]) -> (Engine, Runner, Stubs) {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    if let Some(settings) = settings {
        std::fs::write(runner.home.join("settings.json"), settings).unwrap();
    }
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    engine.queue_job(job_with_profile("scan_r", "standard", phases));
    runner.run(&["run", "--once"], "");
    (engine, runner, stubs)
}

fn result_of(engine: &Engine) -> serde_json::Value {
    engine.results().remove(0).1
}

fn file<'a>(result: &'a serde_json::Value, name: &str) -> &'a str {
    result["files"][name].as_str().unwrap_or_else(|| panic!("no {name}: {result}"))
}

fn phases_run(stubs: &Stubs) -> Vec<String> {
    stubs.agent_runs().iter().map(|run| run.prompt.split_whitespace().next().unwrap().to_string()).collect()
}

const ZERO: [&str; 4] = ["phase=recon list=ok cost=4", "phase=hunt update=ok cost=4", "phase=check real=1 cost=4", "phase=report"];

#[test]
fn with_the_new_flow_on_the_report_is_written_with_no_agent_run_and_no_money_left() {
    let (engine, _runner, stubs) = scan(Some(NEW_FLOW), ZERO);

    let result = result_of(&engine);
    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(phases_run(&stubs), ["phase=recon", "phase=hunt", "phase=check"]);
    let report = file(&result, "REPORT.md");
    assert!(report.starts_with("# Security audit report\n"), "{report}");
    assert!(report.contains("No problem was confirmed"), "{report}");
    assert!(report.contains("0123456789abcdef0123456789abcdef01234567"), "{report}");
    assert!(report.contains("src/api.ts#POST /users"), "the areas not covered are named: {report}");
    assert!(file(&result, "FINDINGS-DETAIL.md").contains("No confirmed finding of medium severity or higher"));
    assert!(file(&result, "NEEDS-VALIDATION.md").contains("Nothing needs validation"));
    let spent: Vec<&str> = result["usage"].as_array().unwrap().iter().map(|phase| phase["phase"].as_str().unwrap()).collect();
    assert_eq!(spent, ["recon", "hunt", "check"]);
}

#[test]
fn without_the_setting_the_report_is_still_an_agent_run() {
    for settings in [None, Some(r#"{"newScanFlow":false}"#), Some(r#"{"gitlabHosts":[]}"#)] {
        let (engine, _runner, stubs) = scan(settings, ["phase=recon list=ok", "phase=hunt", "phase=check real=1", "phase=report"]);

        assert_eq!(phases_run(&stubs), ["phase=recon", "phase=hunt", "phase=check", "phase=report"], "{settings:?}");
        assert_eq!(file(&result_of(&engine), "REPORT.md"), "# Report\n", "{settings:?}");
    }
}

#[test]
fn a_finding_that_passed_the_check_is_in_the_report_and_says_it_was_not_run() {
    let (engine, _runner, _stubs) =
        scan(Some(NEW_FLOW), ["phase=recon list=ok", "phase=hunt update=candidate", "phase=check real=1 records=two", "phase=report"]);

    let result = result_of(&engine);
    assert_eq!(result["state"], "succeeded", "{result}");
    let report = file(&result, "REPORT.md");
    assert!(report.contains("1 confirmed finding (1 high) and 1 lead that needs validation"), "{report}");
    assert!(report.contains("Upload accepts any type"), "{report}");
    assert!(report.contains("read from the code only. It was not run."), "{report}");
    assert!(file(&result, "FINDINGS-DETAIL.md").contains("Upload accepts any type"));
    let leads = file(&result, "NEEDS-VALIDATION.md");
    assert!(leads.contains("Proxy may allow large bodies") && !leads.contains("Upload accepts any type"), "{leads}");
}

#[test]
fn a_partial_scan_in_the_new_flow_keeps_its_first_line_and_has_all_three_report_files() {
    let cases = [
        (["phase=recon list=ok cost=1", "phase=hunt update=ok stop=limit cost=11", "phase=check", "phase=report"], "has no findings file"),
        (
            ["phase=recon list=ok", "phase=hunt update=candidate", "phase=check real=1 records=two stop=limit", "phase=report"],
            "Upload accepts any type",
        ),
    ];
    for (phases, says) in cases {
        let (engine, _runner, _stubs) = scan(Some(NEW_FLOW), phases);

        let result = result_of(&engine);
        assert_eq!(result["state"], "succeeded", "{says}: {result}");
        let report = file(&result, "REPORT.md");
        assert!(report.starts_with("PARTIAL: money ran out; 2 units were not covered."), "{report}");
        assert!(report.contains("# Security audit report") && report.contains("## Coverage"), "{report}");
        assert!(report.contains(says), "{says}: {report}");
        assert_eq!(report.matches("PARTIAL:").count(), 1, "{report}");
        assert!(result["files"]["FINDINGS-DETAIL.md"].is_string() && result["files"]["NEEDS-VALIDATION.md"].is_string(), "{result}");
    }
}
