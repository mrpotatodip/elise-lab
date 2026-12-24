use crate::support;

use serde_json::{json, Value};
use support::{archive_job, job_with_profile, numbered_lines, zip_of, Engine, Runner, Stubs, CODE};

const PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];
const VERIFY: &str = "You verify whether problems";

struct FixCheck {
    engine: Engine,
    runner: Runner,
    stubs: Stubs,
}

fn paired() -> FixCheck {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner.new_flow();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/api.ts", &numbered_lines());
    stubs.repo_file("src/upload.ts", &numbered_lines());
    FixCheck { engine, runner, stubs }
}

fn problem(fingerprint: &str, file: &str) -> Value {
    json!({ "fingerprint": fingerprint, "title": format!("Title of {fingerprint}"), "class": "authz", "file": file, "severity": "high" })
}

fn verify_only(mut job: Value, problems: &[Value]) -> Value {
    job["verifyOnly"] = true.into();
    job["handoverFiles"] = json!([
        { "name": "decided-problems.json", "content": json!({ "problems": [problem("fp-decided", "src/decided.ts")] }).to_string() },
        { "name": "open-problems.json", "content": json!({ "problems": problems }).to_string() },
    ]);
    job
}

fn git_job() -> Value {
    serde_json::from_str(&job_with_profile("scan_v1", "standard", PHASES)).unwrap()
}

fn answers_about(file: &str, answers: Value) -> Value {
    json!({ "when": [VERIFY, format!("The file of these problems: {file}\n")], "answer": { "answers": answers } })
}

fn seen(fingerprint: &str, file: &str, line: u64) -> Value {
    json!({ "fingerprint": fingerprint, "answer": "fix_seen", "file": file, "line": line })
}

fn there(fingerprint: &str) -> Value {
    json!({ "fingerprint": fingerprint, "answer": "still_there", "reason": "no guard" })
}

impl FixCheck {
    fn run(&mut self, job: Value, rules: &[Value]) -> Value {
        self.stubs.script_agents(rules);
        self.engine.queue_job(job.to_string());
        self.runner.run(&["run", "--once"], "");
        self.engine.results().pop().unwrap().1
    }
}

fn answers_of(result: &Value) -> Vec<Value> {
    let text = result["files"]["fix-check-answers.json"].as_str().unwrap_or_else(|| panic!("no answers: {result}"));
    serde_json::from_str::<Value>(text).unwrap()["answers"].as_array().unwrap().clone()
}

fn said(result: &Value) -> Vec<(String, String)> {
    let text = |value: &Value| value.as_str().unwrap().to_string();
    answers_of(result).iter().map(|one| (text(&one["fingerprint"]), text(&one["answer"]))).collect()
}

fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
    list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
}

fn two_files() -> [Value; 3] {
    [problem("fp-a", "src/api.ts"), problem("fp-b", "src/upload.ts"), problem("fp-c", "src/api.ts")]
}

fn two_file_answers() -> [Value; 2] {
    [
        answers_about("src/api.ts", json!([seen("fp-a", "src/api.ts", 7), there("fp-c")])),
        answers_about("src/upload.ts", json!([there("fp-b")])),
    ]
}

#[test]
fn a_fix_check_makes_one_run_for_each_file_of_the_open_problems_and_hunts_for_nothing() {
    let mut check = paired();

    let result = check.run(verify_only(git_job(), &two_files()), &two_file_answers());

    assert_eq!(result["state"], "succeeded", "{result}");
    let runs = check.stubs.agent_runs();
    assert_eq!(runs.len(), 2);
    assert!(runs.iter().all(|run| run.prompt.starts_with(VERIFY) && !run.prompt.contains("fp-decided")));
    assert_eq!(said(&result), pairs(&[("fp-a", "fix_seen"), ("fp-c", "still_there"), ("fp-b", "still_there")]));
    assert_eq!(answers_of(&result)[0], seen("fp-a", "src/api.ts", 7));
    assert!(result["files"].get("findings.json").is_none(), "{result}");
    let report = result["files"]["REPORT.md"].as_str().unwrap();
    assert!(report.contains("did not look for new problems") && !report.starts_with("PARTIAL"), "{report}");
}

#[test]
fn fix_seen_that_names_code_which_does_not_exist_is_cant_tell() {
    let mut check = paired();
    let problems = [problem("fp-a", "src/api.ts"), problem("fp-b", "src/api.ts"), problem("fp-c", "src/api.ts")];
    let rule = answers_about(
        "src/api.ts",
        json!([seen("fp-a", "src/gone.ts", 1), seen("fp-b", "src/api.ts", 900), { "fingerprint": "fp-c", "answer": "fix_seen" }]),
    );

    let result = check.run(verify_only(git_job(), &problems), &[rule]);

    assert_eq!(said(&result), pairs(&[("fp-a", "cant_tell"), ("fp-b", "cant_tell"), ("fp-c", "cant_tell")]));
    assert!(answers_of(&result).iter().all(|one| one.get("file").is_none() && one["reason"].is_string()), "{result}");
}

#[test]
fn a_problem_its_run_never_answers_is_cant_tell() {
    let mut check = paired();
    let problems = [problem("fp-a", "src/api.ts"), problem("fp-b", "src/api.ts")];
    let rule = answers_about("src/api.ts", json!([there("fp-a"), there("fp-not-listed")]));

    let result = check.run(verify_only(git_job(), &problems), &[rule]);

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(said(&result), pairs(&[("fp-a", "still_there"), ("fp-b", "cant_tell")]));
}

#[test]
fn problems_not_reached_for_money_are_cant_tell_and_the_fix_check_is_partial() {
    let mut check = paired();
    let mut job = verify_only(git_job(), &[problem("fp-a", "src/api.ts"), problem("fp-b", "src/upload.ts")]);
    job["profileCapUsd"] = json!(0.5);
    let mut first = answers_about("src/api.ts", json!([there("fp-a")]));
    first["cost"] = json!(0.5);

    let result = check.run(job, &[first]);

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(said(&result), pairs(&[("fp-a", "still_there"), ("fp-b", "cant_tell")]));
    assert_eq!(answers_of(&result)[1]["reason"], "not reached");
    let report = result["files"]["REPORT.md"].as_str().unwrap();
    assert!(report.starts_with("PARTIAL: money ran out;"), "{report}");
}

#[test]
fn problems_not_reached_for_time_are_cant_tell_and_the_fix_check_is_partial() {
    let mut check = paired();
    check.runner.env.push(("ELISE_PHASE_MINUTE_MS", "100".to_string()));
    let mut stuck = answers_about("src/upload.ts", json!([there("fp-b")]));
    stuck["wait"] = json!(true);
    let rules = [answers_about("src/api.ts", json!([there("fp-a")])), stuck];

    let result = check.run(verify_only(git_job(), &[problem("fp-a", "src/api.ts"), problem("fp-b", "src/upload.ts")]), &rules);

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(said(&result), pairs(&[("fp-a", "still_there"), ("fp-b", "cant_tell")]));
    assert_eq!(answers_of(&result)[1]["reason"], "not reached");
    let report = result["files"]["REPORT.md"].as_str().unwrap();
    assert!(report.starts_with("PARTIAL: a phase ran out of time;"), "{report}");
}

#[test]
fn a_resumed_fix_check_still_only_verifies_and_keeps_the_answers_it_had() {
    let mut check = paired();
    let problems = [problem("fp-a", "src/api.ts"), problem("fp-b", "src/upload.ts")];
    let mut signed_out = answers_about("src/upload.ts", json!([there("fp-b")]));
    signed_out["fails"] = json!({"api_error_status": 401, "result": "Invalid API key · Please run /login"});
    let first = check.run(verify_only(git_job(), &problems), &[answers_about("src/api.ts", json!([there("fp-a")])), signed_out]);
    assert_eq!(first["state"], "failed", "{first}");
    let before = check.stubs.agent_runs().len();
    let mut job = verify_only(serde_json::from_str(&job_with_profile("scan_v2", "standard", PHASES)).unwrap(), &problems);
    job["resume"] = true.into();
    job["resumesScanId"] = "scan_v1".into();

    let result = check.run(job, &[answers_about("src/upload.ts", json!([seen("fp-b", "src/upload.ts", 3)]))]);

    assert_eq!(result["state"], "succeeded", "{result}");
    let runs = check.stubs.agent_runs().split_off(before);
    assert_eq!(runs.len(), 1);
    assert!(runs[0].prompt.starts_with(VERIFY), "{}", runs[0].prompt);
    assert_eq!(said(&result), pairs(&[("fp-a", "still_there"), ("fp-b", "fix_seen")]));
    assert!(result["files"].get("findings.json").is_none(), "{result}");
}

#[test]
fn a_fix_check_of_a_new_zip_verifies_the_same_way() {
    let mut check = paired();
    let lines = numbered_lines();
    check.engine.serve_archive("scan_z1", zip_of(&[("package.json", "{}"), ("src/api.ts", &lines), ("src/upload.ts", &lines)]));
    let job = serde_json::from_str(&archive_job("scan_z1", "my-app", PHASES)).unwrap();

    let result = check.run(verify_only(job, &two_files()), &two_file_answers());

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(check.stubs.agent_runs().len(), 2);
    assert_eq!(said(&result), pairs(&[("fp-a", "fix_seen"), ("fp-c", "still_there"), ("fp-b", "still_there")]));
}

#[test]
fn the_answers_it_sends_are_the_shape_elise_reads() {
    let mut check = paired();
    let shared: Value = serde_json::from_str(include_str!("../../../../packages/contracts/fixtures/fix-check-answers/cases.json")).unwrap();
    let answers = shared["answers"].as_array().unwrap();
    let rules = [answers_about("src/api.ts", json!([answers[0], answers[1]])), answers_about("src/upload.ts", json!([answers[2]]))];

    let result = check.run(verify_only(git_job(), &two_files()), &rules);

    assert_eq!(&answers_of(&result), answers);
}

#[test]
fn an_answer_with_an_unknown_field_or_a_wrong_shape_is_not_taken() {
    let mut check = paired();
    let problems = [problem("fp-a", "src/api.ts"), problem("fp-b", "src/api.ts"), problem("fp-c", "src/api.ts")];
    let mut extra = there("fp-a");
    extra["confidence"] = json!("high");
    let rule = answers_about("src/api.ts", json!([extra, { "fingerprint": "fp-b", "answer": "still_there", "reason": 4 }, there("fp-c")]));

    let result = check.run(verify_only(git_job(), &problems), &[rule]);

    assert_eq!(said(&result), pairs(&[("fp-a", "cant_tell"), ("fp-b", "cant_tell"), ("fp-c", "still_there")]));
}

#[test]
fn fix_seen_in_a_very_large_file_still_needs_a_line_the_file_has() {
    let mut check = paired();
    check.stubs.repo_file("src/bundle.js", &"var a = 1;\n".repeat(800_000));
    let problems = [problem("fp-a", "src/api.ts"), problem("fp-b", "src/api.ts")];
    let rule = answers_about("src/api.ts", json!([seen("fp-a", "src/bundle.js", 900_000), seen("fp-b", "src/bundle.js", 800_000)]));

    let result = check.run(verify_only(git_job(), &problems), &[rule]);

    assert_eq!(said(&result), pairs(&[("fp-a", "cant_tell"), ("fp-b", "fix_seen")]));
}

#[test]
fn a_resumed_earlier_fix_check_sends_none_of_the_files_of_its_full_scan() {
    let mut check = paired();
    let problems = [problem("fp-a", "src/api.ts")];
    let mut signed_out = answers_about("src/api.ts", json!([there("fp-a")]));
    signed_out["fails"] = json!({"api_error_status": 401, "result": "Invalid API key · Please run /login"});
    let first = check.run(verify_only(git_job(), &problems), &[signed_out]);
    assert_eq!(first["state"], "failed", "{first}");
    let out = check.stubs.work_folder("scan_v1").join("out");
    std::fs::write(out.join("findings.json"), "[]").unwrap();
    std::fs::write(out.join("coverage-ledger.json"), "[]").unwrap();
    let mut job = verify_only(serde_json::from_str(&job_with_profile("scan_v2", "standard", PHASES)).unwrap(), &problems);
    job["resume"] = true.into();
    job["resumesScanId"] = "scan_v1".into();

    let result = check.run(job, &[answers_about("src/api.ts", json!([there("fp-a")]))]);

    assert_eq!(result["state"], "succeeded", "{result}");
    let sent: Vec<&String> = result["files"].as_object().unwrap().keys().collect();
    assert!(!sent.iter().any(|name| *name == "findings.json" || *name == "coverage-ledger.json"), "{sent:?}");
}
