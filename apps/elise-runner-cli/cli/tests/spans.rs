use crate::support;

use serde_json::{json, Value};
use std::collections::BTreeSet;
use support::{clean_critic, hunted_unit, job_with_profile, recon_entry, recon_rule, Engine, Runner, CODE};

const PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];
const ALLOWED_FIELDS: [&str; 12] =
    ["scan_id", "state", "phase", "cost_usd", "ok", "run", "budget_usd", "limit_secs", "end", "call", "attempts", "status"];

fn spans_of(log: &str) -> Vec<Value> {
    log.lines().map(|line| serde_json::from_str(line).unwrap_or_else(|why| panic!("not a JSON line ({why}): {line}"))).collect()
}

#[test]
fn a_scan_writes_its_span_tree_to_a_local_file_with_no_code_path_prompt_or_finding_in_it() {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner.new_flow();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/api.ts", "export const users = 1;\n");
    let mut recon = recon_rule(&[recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control")]);
    recon["cost"] = json!(0.5);
    let hunter = json!({
        "when": ["You are one hunter"],
        "answer": { "units": [hunted_unit("u1", "src/api.ts", &[])], "candidates": [] },
    });
    stubs.script_agents(&[recon, hunter, clean_critic()]);
    engine.queue_job(job_with_profile("scan_spans", "standard", PHASES).to_string());

    let output = runner.run(&["run", "--once", "--verbose"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let log = std::fs::read_to_string(runner.home.join("logs").join("scan-scan_spans.jsonl")).expect("the Scan wrote its span file");
    let spans = spans_of(&log);
    let named = |name: &str| spans.iter().filter(|span| span["name"] == name).collect::<Vec<_>>();
    let scan = named("scan");
    assert_eq!(scan.len(), 1, "{log}");
    assert_eq!((scan[0]["parent"].clone(), scan[0]["fields"]["state"].clone()), (Value::Null, json!("succeeded")), "{log}");
    let phases = named("phase");
    let phase_names: BTreeSet<&str> = phases.iter().filter_map(|span| span["fields"]["phase"].as_str()).collect();
    assert_eq!(phase_names, BTreeSet::from(["recon", "hunt", "check", "report"]), "{log}");
    assert!(phases.iter().all(|phase| phase["parent"] == scan[0]["span"]), "{log}");
    let runs = named("agent_run");
    assert!(!runs.is_empty(), "{log}");
    for run in &runs {
        let parent = phases.iter().find(|phase| phase["span"] == run["parent"]);
        assert!(parent.is_some(), "an Agent run under a Phase: {run} in {log}");
    }
    let recon_phase = phases.iter().find(|phase| phase["fields"]["phase"] == "recon").unwrap();
    assert_eq!(recon_phase["fields"]["cost_usd"], 0.5, "{log}");
    assert!(!named("engine_call").is_empty(), "{log}");
    assert!(spans.iter().any(|span| span["level"] == "DEBUG"), "--verbose recorded no DEBUG span: {log}");

    for span in &spans {
        for field in span["fields"].as_object().unwrap().keys() {
            assert!(ALLOWED_FIELDS.contains(&field.as_str()), "a field outside the list: {field} in {span}");
        }
    }
    let home = runner.home.display().to_string();
    for private in ["src/api.ts", "An API with uploads.", "acme/widgets", "You are one hunter", "MODEL-WORDS", "fp-", home.as_str()] {
        assert!(!log.contains(private), "{private} is in the span file:\n{log}");
    }
}
