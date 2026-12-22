mod support;

use support::{job, Engine, Runner, CODE};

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
