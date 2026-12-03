mod support;

use serde_json::{json, Value};
use support::{clean_critic, hunted_unit, job_with_profile, recon_entry, recon_rule, Engine, Runner, Stubs, CODE};

const NEW_FLOW: &str = r#"{"newScanFlow":true}"#;

fn scripted(recon_cost: f64, mut hunter: Value) -> [Value; 3] {
    let mut recon = recon_rule(&[
        recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control"),
        recon_entry("src/upload.ts#POST /upload", "src/upload.ts", "Resource and file handling"),
    ]);
    recon["cost"] = json!(recon_cost);
    hunter["when"] = json!(["You are one hunter"]);
    [recon, hunter, clean_critic()]
}

fn scan(settings: Option<&str>, phases: [&str; 4]) -> (Engine, Runner, Stubs) {
    scan_scripted(settings, phases, &[])
}

fn scan_scripted(settings: Option<&str>, phases: [&str; 4], rules: &[Value]) -> (Engine, Runner, Stubs) {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    if let Some(settings) = settings {
        std::fs::write(runner.home.join("settings.json"), settings).unwrap();
    }
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/api.ts", "export const users = 1;\n");
    stubs.script_agents(rules);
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

const PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];

#[test]
fn with_the_new_flow_on_the_report_is_written_with_no_agent_run_and_no_money_left() {
    let mut blocked = hunted_unit("u1", "src/api.ts", &[]);
    blocked["disposition"] = json!("blocked");
    blocked["unresolved"] = json!(["The proxy settings are not in the repository."]);
    let answer = json!({"units": [blocked, hunted_unit("u2", "src/upload.ts", &[])], "candidates": []});
    let (engine, _runner, stubs) = scan_scripted(Some(NEW_FLOW), PHASES, &scripted(6.0, json!({"answer": answer, "cost": 6})));

    let result = result_of(&engine);
    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(stubs.agent_runs().len(), 2, "recon and one hunter: no money for a critic, nothing to check, and no report run");
    let report = file(&result, "REPORT.md");
    assert!(report.starts_with("PARTIAL: money ran out; 0 units were not covered.\n\n# Security audit report\n"), "{report}");
    assert!(report.contains("No coverage critic pass is recorded"), "{report}");
    assert!(report.contains("No problem was confirmed"), "{report}");
    assert!(report.contains("0123456789abcdef0123456789abcdef01234567"), "{report}");
    assert!(report.contains("src/api.ts#POST /users"), "the areas not covered are named: {report}");
    assert!(file(&result, "FINDINGS-DETAIL.md").contains("No confirmed finding of medium severity or higher"));
    assert!(file(&result, "NEEDS-VALIDATION.md").contains("Nothing needs validation"));
    let spent: Vec<&str> = result["usage"].as_array().unwrap().iter().map(|phase| phase["phase"].as_str().unwrap()).collect();
    assert_eq!(spent, ["recon", "hunt"]);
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
fn a_partial_scan_in_the_new_flow_keeps_its_first_line_and_has_all_three_report_files() {
    let capped = json!({"subtype": "error_max_budget_usd", "cost": 11});
    let (engine, _runner, _stubs) = scan_scripted(Some(NEW_FLOW), PHASES, &scripted(1.0, capped));

    let result = result_of(&engine);
    assert_eq!(result["state"], "succeeded", "{result}");
    let report = file(&result, "REPORT.md");
    assert!(report.starts_with("PARTIAL: money ran out; 2 units were not covered."), "{report}");
    assert!(report.contains("# Security audit report") && report.contains("## Coverage"), "{report}");
    assert!(report.contains("No problem was confirmed"), "{report}");
    assert_eq!(report.matches("PARTIAL:").count(), 1, "{report}");
    assert!(result["files"]["FINDINGS-DETAIL.md"].is_string() && result["files"]["NEEDS-VALIDATION.md"].is_string(), "{result}");
}
