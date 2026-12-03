mod support;

use serde_json::{json, Value};
use support::{job_with_profile, recon_entry, recon_rule, Engine, Runner, Stubs, CODE};

const NEW_FLOW: &str = r#"{"newScanFlow":true}"#;
const ROUTES: &str = "import { Hono } from 'hono';\nexport const app = new Hono();\napp.post('/upload', checkType, upload);\napp.get('/health', health);\napp.delete('/files/:id', remove);\n";

fn scan(settings: Option<&str>) -> (Value, Stubs) {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    if let Some(settings) = settings {
        std::fs::write(runner.home.join("settings.json"), settings).unwrap();
    }
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/upload.ts", ROUTES);
    stubs.repo_file("src/api.ts", "export const users = 1;\n");
    let mut recon = recon_rule(&[
        recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control"),
        recon_entry("src/upload.ts#POST /upload", "src/upload.ts", "Resource and file handling"),
    ]);
    recon["answer"]["routes_left_out"] = json!([{ "surface": "src/upload.ts#GET /health", "reason": "answers with a fixed text" }]);
    stubs.script_agents(&[recon, json!({ "when": ["You are one hunter"], "text": "no answer" }), support::clean_critic()]);
    engine.queue_job(job_with_profile(
        "scan_routes",
        "standard",
        ["phase=recon list=ok leftout=health cost=1", "phase=hunt cost=1", "phase=check real=1 cost=1", "phase=report cost=1"],
    ));
    runner.run(&["run", "--once"], "");
    (engine.results().remove(0).1, stubs)
}

fn surfaces(result: &Value) -> Vec<String> {
    let ledger: Vec<Value> = serde_json::from_str(result["files"]["coverage-ledger.json"].as_str().unwrap()).unwrap();
    let mut surfaces: Vec<String> = ledger.iter().map(|unit| unit["surface"].as_str().unwrap().to_string()).collect();
    surfaces.sort();
    surfaces.dedup();
    surfaces
}

#[test]
fn a_route_the_agent_forgot_becomes_a_coverage_unit_and_one_left_out_keeps_its_reason() {
    let (result, stubs) = scan(Some(NEW_FLOW));

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(surfaces(&result), ["src/api.ts#POST /users", "src/upload.ts#DELETE /files/:id", "src/upload.ts#POST /upload"]);
    assert!(result["files"]["recon-list.applied.json"].as_str().unwrap().contains("answers with a fixed text"), "{result}");
    assert!(result["files"].get("route-list.json").is_none(), "{result}");
    let asked = &stubs.agent_runs()[0].prompt;
    assert!(asked.contains("routes_left_out") && asked.contains("src/upload.ts#DELETE /files/:id"), "{asked}");
    assert!(result["files"]["REPORT.md"].as_str().unwrap().contains("src/upload.ts#DELETE /files/:id"), "{result}");
}

#[test]
fn without_the_setting_no_route_is_listed_or_added() {
    let (result, stubs) = scan(None);

    assert_eq!(surfaces(&result), ["src/api.ts#POST /users", "src/upload.ts#POST /upload"]);
    assert!(!stubs.agent_runs()[0].prompt.contains("routes_left_out"));
}
