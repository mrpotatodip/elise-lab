use crate::support;

use serde_json::{json, Value};
use support::{clean_critic, hunted_unit, job, job_with_profile, recon_entry, recon_rule, Engine, Runner, CODE};

const PLAIN: [&str; 4] = ["phase=recon cost=1", "phase=hunt cost=1", "phase=check cost=1", "phase=report cost=1"];

const DIFF: &str = "diff --git a/src/guard.ts b/src/guard.ts
--- a/src/guard.ts
+++ b/src/guard.ts
@@ -3 +2,0 @@ secret_code_line
-if (!owner) deny();
@@ -9,0 +9,2 @@
+launchTheMissiles();
+andMore();
diff --git a/src/old.ts b/src/new.ts
similarity index 100%
rename from src/old.ts
rename to src/new.ts
";

fn diff_job(scan_id: &str) -> String {
    let mut job: serde_json::Value = serde_json::from_str(&job(scan_id, PLAIN)).unwrap();
    job["ref"] = "feature/login".into();
    job["diffBase"] = "main".into();
    job.to_string()
}

#[test]
fn a_diff_scan_reports_the_changed_lines_as_positions_and_reads_the_whole_pull_request() {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    assert_eq!(runner.run(&["pair", CODE, "--yes"], "").code, 0);
    let stubs = runner.stub_tools(&["claude", "node"]);
    stubs.script_diff(DIFF);
    engine.queue_job(diff_job("scan_d1"));

    let output = runner.run(&["run", "--once"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    let (_, result) = &engine.results()[0];
    assert_eq!(result["state"], "succeeded", "{result}");
    let lines: serde_json::Value = serde_json::from_str(result["files"]["changed-lines.json"].as_str().unwrap()).unwrap();
    assert_eq!(
        lines["files"],
        serde_json::json!([{
            "path": "src/guard.ts",
            "added": [[9, 10]],
            "changed": [],
            "removed": [{ "from": 3, "to": 3, "after": 2 }]
        }])
    );
    let sent = result["files"]["changed-lines.json"].as_str().unwrap();
    assert!(!sent.contains("launchTheMissiles") && !sent.contains("deny"), "{sent}");
    let calls = stubs.git_calls();
    assert!(calls.contains("fetch origin refs/heads/main:refs/elise/base"), "{calls}");
    assert!(calls.contains("diff -U0 -M"), "{calls}");
    assert!(calls.contains("refs/elise/base...HEAD"), "{calls}");
    assert!(!calls.contains("--depth"), "{calls}");
}

const NEW_FLOW_PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];
const ROUTES: &str =
    "import { Hono } from 'hono';\nexport const app = new Hono();\napp.get('/health', health);\napp.delete('/files/:id', remove);\n";

fn hunter_covering(count: usize) -> Value {
    let units: Vec<Value> = (1..=count).map(|n| hunted_unit(&format!("u{n}"), "src/guard.ts", &[])).collect();
    json!({ "when": ["You are one hunter"], "answer": { "units": units, "candidates": [] } })
}

#[test]
fn the_new_flow_hunts_only_the_changed_code_and_covers_every_changed_file_that_holds_code() {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    assert_eq!(runner.run(&["pair", CODE, "--yes"], "").code, 0);
    runner.new_flow();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/guard.ts", "export const guard = 1;\n");
    stubs.repo_file("src/api.ts", ROUTES);
    stubs.script_diff(DIFF);
    let recon = recon_rule(&[recon_entry("src/api.ts#GET /health", "src/api.ts", "Access control")]);
    stubs.script_agents(&[recon, hunter_covering(6), clean_critic()]);
    let mut job: Value = serde_json::from_str(&job_with_profile("scan_d2", "standard", NEW_FLOW_PHASES)).unwrap();
    job["ref"] = "feature/login".into();
    job["diffBase"] = "main".into();
    engine.queue_job(job.to_string());

    runner.run(&["run", "--once"], "");

    let (_, result) = &engine.results()[0];
    let runs = stubs.agent_runs();
    let recon_prompt = &runs[0].prompt;
    assert!(recon_prompt.contains("diff Scan of one pull request") && recon_prompt.contains("src/guard.ts"), "{recon_prompt}");
    let ledger = result["files"]["coverage-ledger.json"].as_str().unwrap_or_else(|| panic!("{result}"));
    let ledger: Vec<Value> = serde_json::from_str(ledger).unwrap();
    let surfaces: Vec<&str> = ledger.iter().map(|unit| unit["surface"].as_str().unwrap()).collect();
    assert!(surfaces.contains(&"src/guard.ts#changed code"), "the app adds the changed file the agent left out: {surfaces:?}");
    assert!(surfaces.iter().all(|surface| !surface.contains("DELETE")), "no route of an unchanged file is added: {surfaces:?}");
    let hunters: Vec<_> = runs.iter().filter(|run| run.prompt.starts_with("You are one hunter")).collect();
    assert!(!hunters.is_empty() && hunters.iter().all(|run| run.prompt.contains("Hunt only the changed code")), "{}", hunters.len());
    assert!(hunters.iter().all(|run| run.value_of("--tools") == Some("Read,Glob,Grep")), "a diff Scan's hunters keep file access");
    for asked in ["## Structured hunter result", "report-schema.json, whose confirmed and needs_validation branches"] {
        assert!(hunters.iter().all(|run| run.prompt.contains(asked)), "a diff Scan's hunters write whole records: {asked}");
    }
    assert!(hunters.iter().all(|run| !run.prompt.contains("has no trace, evidence, severity or description")));
    let spent: Vec<&str> = result["usage"].as_array().unwrap().iter().map(|phase| phase["phase"].as_str().unwrap()).collect();
    assert_eq!(spent, ["recon", "hunt"], "no run reads the code for leads");
    assert_eq!(result["state"], "succeeded", "{result}");
}
