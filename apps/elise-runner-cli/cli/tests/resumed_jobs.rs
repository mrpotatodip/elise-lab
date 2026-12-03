mod support;

use serde_json::{json, Value};
use std::path::PathBuf;
use support::{
    apart_rule, clean_critic, hunted_unit, job_with_profile, line_of, merge_rule, numbered_lines, recon_entry, recon_rule, AgentRunGiven,
    Engine, Runner, Stubs, CODE, CRITIC, MERGE,
};

const PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];
const NEW_FLOW: &str = r#"{"newScanFlow":true}"#;
const OLD_FLOW: &str = r#"{"newScanFlow":false}"#;
const RECON: &str = "You are the reconnaissance run";
const HUNTER: &str = "You are one hunter";
const CHECKER: &str = "You are one checker";
const FINAL: &str = "verify this final record";
const LOOK_AGAIN: &str = "You look again at one open problem";

struct Scan {
    engine: Engine,
    runner: Runner,
    stubs: Stubs,
    profile: &'static str,
    earlier: Vec<String>,
    seen: usize,
    open: Vec<&'static str>,
}

fn paired(profile: &'static str) -> Scan {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    std::fs::write(runner.home.join("settings.json"), NEW_FLOW).unwrap();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/api.ts", "export const users = 1;\n");
    stubs.repo_file("src/upload.ts", &numbered_lines());
    Scan { engine, runner, stubs, profile, earlier: Vec::new(), seen: 0, open: Vec::new() }
}

impl Scan {
    fn queue(&mut self, rules: &[Value]) -> String {
        let rules: Vec<Value> = rules.iter().cloned().chain([apart_rule(&["fp-1", "fp-2"])]).collect();
        self.stubs.script_agents(&rules);
        let scan_id = format!("scan_r{}", self.earlier.len() + 1);
        let mut job: Value = serde_json::from_str(&job_with_profile(&scan_id, self.profile, PHASES)).unwrap();
        if !self.open.is_empty() {
            let problems: Vec<Value> =
                self.open.iter().map(|print| json!({"fingerprint": print, "title": "Earlier", "class": "x"})).collect();
            job["handoverFiles"] = json!([{"name": "open-problems.json", "content": json!({"problems": problems}).to_string()}]);
        }
        if let Some(last) = self.earlier.last() {
            job["resume"] = true.into();
            job["resumesScanId"] = last.as_str().into();
            job["earlierScanIds"] = json!(self.earlier);
        }
        self.engine.queue_job(job.to_string());
        self.earlier.push(scan_id.clone());
        scan_id
    }

    fn run(&mut self, rules: &[Value]) -> Value {
        self.seen = self.stubs.agent_runs().len();
        self.queue(rules);
        self.runner.run(&["run", "--once"], "");
        self.engine.results().pop().unwrap().1
    }

    #[cfg(unix)]
    fn killed_while_waiting(&mut self, rules: &[Value], saved: &[&str]) {
        let scan_id = self.queue(rules);
        let running = self.runner.start(&["run", "--once"]);
        let agent = self.stubs.waiting_agents(1)[0];
        let answers = self.stubs.work_folder(&scan_id).join("answers");
        assert!(support::until(|| saved.iter().all(|key| answers.join(format!("{key}.json")).is_file())), "no {saved:?} saved");
        running.kill();
        let _ = std::process::Command::new("kill").args(["-9", &agent.to_string()]).status();
        std::fs::remove_file(self.stubs.record.join("waiting-all.txt")).unwrap();
    }

    fn new_runs(&self) -> Vec<AgentRunGiven> {
        self.stubs.agent_runs().split_off(self.seen)
    }

    fn started(&self) -> Vec<String> {
        let mut started: Vec<String> = self.new_runs().iter().map(|run| what(&run.prompt)).collect();
        started.sort();
        started
    }

    fn answer_file(&self, key: &str) -> PathBuf {
        self.stubs.work_folder(self.earlier.last().unwrap()).join("answers").join(format!("{key}.json"))
    }
}

fn what(prompt: &str) -> String {
    let after = |mark: &str| prompt.split(mark).nth(1).and_then(|rest| rest.split(['.', '\n']).next()).unwrap_or_default();
    if prompt.starts_with(RECON) {
        "recon".to_string()
    } else if prompt.starts_with(HUNTER) {
        after("Your agent ID is ").to_string()
    } else if prompt.starts_with(CRITIC) {
        "critic".to_string()
    } else if prompt.starts_with(MERGE) {
        "merge".to_string()
    } else if prompt.starts_with(LOOK_AGAIN) {
        format!("look {}", after("Open problem fingerprint: "))
    } else if prompt.contains(FINAL) {
        format!("final {}", after("Candidate fingerprint: "))
    } else if prompt.starts_with(CHECKER) {
        format!("check {}", after("Candidate fingerprint: "))
    } else {
        format!("other: {prompt}")
    }
}

fn recon(cost: f64) -> Value {
    let mut rule = recon_rule(&[
        recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control"),
        recon_entry("src/upload.ts#POST /upload", "src/upload.ts", "Resource and file handling"),
    ]);
    rule["cost"] = json!(cost);
    rule
}

fn candidate(fingerprint: &str) -> Value {
    json!({"fingerprint": fingerprint, "proposed_verdict": "confirmed", "title": "Upload accepts any type", "trace": [{"kind": "sink", "file": "src/upload.ts", "line": line_of(fingerprint), "scope": "upload", "description": "the write"}]})
}

fn two_candidates(cost: f64) -> Value {
    let units = [hunted_unit("u1", "src/api.ts", &["fp-2"]), hunted_unit("u2", "src/upload.ts", &["fp-1"])];
    json!({ "when": [HUNTER], "answer": { "units": units, "candidates": [candidate("fp-1"), candidate("fp-2")] }, "cost": cost })
}

fn rejected(fingerprint: &str) -> Value {
    let record = json!({
        "verdict": "rejected", "fingerprint": fingerprint, "title": "Not a problem", "description": "A claim.", "claimed_root_cause": "A cause.",
        "trace": [{"kind": "sink", "file": "src/upload.ts", "line": 1, "scope": "upload", "description": "the write"}],
        "evidence": [{"file": "src/upload.ts", "line": 1, "description": "the check"}], "reason": "The type is checked."
    });
    json!({ "when": [format!("Candidate fingerprint: {fingerprint}\n")], "answer": {"decision": "rejected", "record": record} })
}

fn confirmed(fingerprint: &str) -> Value {
    let record = json!({
        "verdict": "confirmed", "fingerprint": fingerprint, "title": "Upload accepts any type", "description": "Any file is stored.",
        "root_cause": "No type check.", "intended_behavior": "Only images are stored.",
        "trace": [{"kind": "sink", "file": "src/upload.ts", "line": 1, "scope": "upload", "description": "the write"}],
        "evidence": [{"file": "src/upload.ts", "line": 1, "description": "no check"}], "conditions": [],
        "execution": {"attacker_perspective": "a signed-in user", "payloads": ["a text file"], "instructions": ["Upload the file."], "observed_result": "The source writes the file with no type check. Read, not run."},
        "remediation": {"strategy": "Check the type before the write."},
        "severity": {"likelihood": {"score": "high", "reason": "any user"}, "impact": {"score": "high", "reason": "stored content"}, "overall_severity": "high"},
        "confidence": {"score": "medium", "reason": "source only"}
    });
    json!({ "when": [format!("Candidate fingerprint: {fingerprint}\n")], "answer": {"decision": "confirmed", "record": record} })
}

fn verified(fingerprint: &str) -> Value {
    json!({ "when": [format!("Candidate fingerprint: {fingerprint}\n"), FINAL], "answer": {"decision": "verified", "fingerprint": fingerprint} })
}

const LIMIT_WORDS: &str = "You've hit your 5-hour limit · resets 5:40pm (Pacific/Auckland)";

fn at_the_usage_limit(mut rule: Value) -> Value {
    rule["fails"] = json!({"api_error_status": 429, "result": LIMIT_WORDS});
    rule["sleepMs"] = json!(1500);
    rule
}

fn overloaded(mut rule: Value) -> Value {
    rule["fails"] = json!({"api_error_status": 529, "result": "API Error: Repeated 529 Overloaded errors"});
    rule
}

fn waits(mut rule: Value) -> Value {
    rule["wait"] = json!(true);
    rule
}

fn costing(mut rule: Value, cost: f64) -> Value {
    rule["cost"] = json!(cost);
    rule
}

fn json_file(result: &Value, name: &str) -> Value {
    serde_json::from_str(result["files"][name].as_str().unwrap_or_else(|| panic!("no {name}: {result}"))).unwrap()
}

fn verdicts(result: &Value) -> Vec<(String, String)> {
    let text = |value: &Value| value.as_str().unwrap().to_string();
    json_file(result, "findings.json").as_array().unwrap().iter().map(|f| (text(&f["fingerprint"]), text(&f["verdict"]))).collect()
}

fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
    list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
}

fn stopped_in_check(profile: &'static str) -> Scan {
    let mut scan = paired(profile);
    let result =
        scan.run(&[recon(2.0), two_candidates(3.0), clean_critic(), costing(rejected("fp-1"), 1.0), at_the_usage_limit(rejected("fp-2"))]);
    assert_eq!(result["state"], "failed", "{result}");
    scan
}

#[test]
fn a_resume_runs_only_the_checker_that_gave_no_answer_and_counts_what_was_spent() {
    let mut scan = stopped_in_check("standard");

    let result = scan.run(&[rejected("fp-2")]);

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.started(), ["check fp-2"]);
    assert_eq!(scan.new_runs()[0].value_of("--max-budget-usd"), Some("5.5"), "of $12, $6 was spent and $0.50 is held back for a retry");
    assert_eq!(verdicts(&result), pairs(&[("fp-1", "rejected"), ("fp-2", "rejected")]));
    assert_eq!(json_file(&result, "run-metadata.json")["run_status"], "complete");
}

#[test]
fn a_login_claude_refuses_ends_the_scan_at_once_and_resume_keeps_the_finished_work() {
    let mut scan = paired("standard");
    let mut signed_out = rejected("fp-2");
    signed_out["fails"] = json!({"api_error_status": 401, "result": "Invalid API key · Please run /login"});

    let first = scan.run(&[recon(0.0), two_candidates(0.0), clean_critic(), rejected("fp-1"), signed_out]);

    assert_eq!(first["state"], "failed", "{first}");
    let error = first["error"].as_str().unwrap();
    assert!(error.contains("Please run /login") && error.contains("claude auth login") && error.contains("Resume"), "{error}");
    assert_eq!(scan.started().iter().filter(|run| *run == "check fp-2").count(), 1, "no retry: {:?}", scan.started());

    let result = scan.run(&[rejected("fp-2")]);

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.started(), ["check fp-2"]);
}

#[test]
#[cfg(unix)]
fn money_held_for_a_run_that_never_reported_is_still_held_after_a_resume() {
    let mut scan = paired("standard");
    scan.killed_while_waiting(
        &[recon(0.0), two_candidates(5.0), clean_critic(), costing(rejected("fp-1"), 1.0), waits(rejected("fp-2"))],
        &["checker-1"],
    );

    let result = scan.run(&[rejected("fp-2")]);

    assert_eq!(result["state"], "succeeded", "{result}");
    let budget: f64 = scan.new_runs()[0].value_of("--max-budget-usd").unwrap().parse().unwrap();
    assert!(budget < 3.7, "of $12, $6 was spent and over $2 is held for the killed run: {budget}");
}

#[test]
fn a_usage_limit_starts_no_more_runs_saves_those_still_working_and_resume_runs_the_rest() {
    let names: Vec<String> = (10..18).map(|n| format!("fp-{n}")).collect();
    let held: Vec<&str> = names.iter().map(String::as_str).collect();
    let units = [hunted_unit("u1", "src/api.ts", &[]), hunted_unit("u2", "src/upload.ts", &held)];
    let candidates: Vec<Value> = held.iter().map(|name| candidate(name)).collect();
    let hunter = json!({ "when": [HUNTER], "answer": { "units": units, "candidates": candidates } });
    let mut limited = at_the_usage_limit(rejected("fp-10"));
    limited["sleepMs"] = json!(0);
    let mut rules = vec![recon(0.0), hunter, clean_critic(), apart_rule(&held), limited];
    rules.extend(held[1..].iter().map(|name| {
        let mut rule = rejected(name);
        rule["sleepMs"] = json!(1500);
        rule
    }));
    let mut scan = paired("standard");

    let first = scan.run(&rules);

    assert_eq!(first["state"], "failed", "{first}");
    let error = first["error"].as_str().unwrap();
    assert!(error.contains("usage limit reached") && error.contains(LIMIT_WORDS), "{error}");
    assert_eq!(scan.started().iter().filter(|run| run.starts_with("check ")).count(), 6, "no run after the limit: {:?}", scan.started());

    let result = scan.run(&held.iter().map(|name| rejected(name)).collect::<Vec<_>>());

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.started(), ["check fp-10", "check fp-16", "check fp-17"]);
}

#[test]
fn three_outages_in_a_row_end_the_scan_and_resume_keeps_the_finished_work() {
    let mut scan = paired("standard");
    scan.runner.env.push(("ELISE_OUTAGE_WAIT_MS", "300".to_string()));

    let first = scan.run(&[recon(0.0), two_candidates(0.0), clean_critic(), rejected("fp-1"), overloaded(rejected("fp-2"))]);

    assert_eq!(first["state"], "failed", "{first}");
    let error = first["error"].as_str().unwrap();
    assert!(error.contains("three times in a row") && error.contains("529 Overloaded") && error.contains("Resume"), "{error}");
    assert_eq!(scan.started().iter().filter(|run| *run == "check fp-2").count(), 3);

    let result = scan.run(&[rejected("fp-2")]);

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.started(), ["check fp-2"]);
}

#[test]
fn a_damaged_or_untrue_saved_answer_is_asked_for_again() {
    for damage in ["cut short", "a line the file does not have", "another candidate"] {
        let mut scan = stopped_in_check("standard");
        let path = scan.answer_file("checker-1");
        let saved = std::fs::read_to_string(&path).unwrap();
        let mut edited: Value = serde_json::from_str(&saved).unwrap();
        match damage {
            "cut short" => std::fs::write(&path, &saved[..saved.len() / 2]).unwrap(),
            "a line the file does not have" => {
                edited["answer"]["record"]["trace"][0]["line"] = json!(90);
                std::fs::write(&path, edited.to_string()).unwrap();
            }
            _ => std::fs::write(&path, saved.replace("fp-1", "fp-9")).unwrap(),
        }

        let result = scan.run(&[rejected("fp-1"), rejected("fp-2")]);

        assert_eq!(result["state"], "succeeded", "{damage}: {result}");
        assert_eq!(scan.started(), ["check fp-1", "check fp-2"], "{damage}");
        assert!(scan.new_runs().iter().all(|run| !run.prompt.contains("was refused")), "{damage}: it still has its retry");
        assert_eq!(verdicts(&result), pairs(&[("fp-1", "rejected"), ("fp-2", "rejected")]), "{damage}");
    }
}

#[test]
fn a_resume_repeats_neither_the_merge_run_nor_a_short_check_that_answered() {
    let same = merge_rule(json!([{"fingerprints": ["fp-1", "fp-2"], "same": "yes", "reason": "one cause"}]));
    let unusable = json!({"when": [MERGE], "text": "no"});
    for (merge, kept) in [(same, vec!["fp-1"]), (unusable, vec!["fp-1", "fp-2"])] {
        let looked = |print: &str, answer: &str| json!({"when": [LOOK_AGAIN, format!("Open problem fingerprint: {print}\n")], "answer": {"fingerprint": print, "answer": answer}});
        let mut scan = paired("standard");
        scan.open = vec!["fp-old", "fp-older"];
        let first = scan.run(&[
            recon(0.0),
            two_candidates(0.0),
            clean_critic(),
            merge,
            rejected("fp-1"),
            rejected("fp-2"),
            looked("fp-old", "gone"),
            at_the_usage_limit(looked("fp-older", "gone")),
        ]);
        assert_eq!(first["state"], "failed", "{first}");

        let result = scan.run(&[looked("fp-older", "still_there")]);

        assert_eq!(result["state"], "succeeded", "{result}");
        assert_eq!(scan.started(), ["look fp-older"]);
        let checked: Vec<String> = verdicts(&result).into_iter().map(|(print, _)| print).collect();
        assert_eq!(checked, kept);
        assert_eq!(
            json_file(&result, "open-problem-checks.json"),
            json!({"checks": [{"fingerprint": "fp-old", "answer": "gone"}, {"fingerprint": "fp-older", "answer": "still_there"}]})
        );
    }
}

#[test]
fn a_resume_in_deep_keeps_the_checks_and_runs_only_the_missing_final_verification() {
    let mut scan = paired("deep");
    let first = scan.run(&[
        recon(0.0),
        two_candidates(0.0),
        clean_critic(),
        verified("fp-1"),
        at_the_usage_limit(verified("fp-2")),
        confirmed("fp-1"),
        confirmed("fp-2"),
    ]);
    assert_eq!(first["state"], "failed", "{first}");

    let result = scan.run(&[verified("fp-2")]);

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.started(), ["final fp-2"]);
    assert_eq!(verdicts(&result), pairs(&[("fp-1", "confirmed"), ("fp-2", "confirmed")]));
    let pushed: Vec<Value> = scan.engine.finding_batches().into_iter().flatten().collect();
    assert!(pushed.iter().filter(|finding| finding["fingerprint"] == "fp-1").count() >= 2, "the new Scan gets it too: {pushed:?}");
    assert_eq!(json_file(&result, "run-metadata.json")["final_verifiers"].as_array().unwrap().len(), 2);
}

#[cfg(unix)]
#[test]
fn a_scan_killed_while_hunting_and_killed_again_runs_each_hunter_once_it_answered() {
    let entries: Vec<Value> = (100..120).map(|n| recon_entry(&format!("src/api.ts#GET /r{n}"), "src/api.ts", "Access control")).collect();
    let group = |agent: &str, from: usize| {
        let units: Vec<Value> = (from..from + 10).map(|n| hunted_unit(&format!("u{n}"), "src/api.ts", &[])).collect();
        json!({ "when": [HUNTER, format!("Your agent ID is {agent}.")], "answer": { "units": units, "candidates": [] } })
    };
    let mut scan = paired("standard");
    scan.killed_while_waiting(&[recon_rule(&entries), group("hunter-1", 1), waits(group("hunter-2", 11))], &["recon", "hunter-1"]);
    scan.seen = scan.stubs.agent_runs().len();
    scan.killed_while_waiting(&[group("hunter-2", 11), waits(clean_critic())], &["recon", "hunter-1", "hunter-2"]);
    assert_eq!(scan.started(), ["critic", "hunter-2"]);

    let result = scan.run(&[clean_critic()]);

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.started(), ["critic"]);
    let ledger = json_file(&result, "coverage-ledger.json");
    let mut owners: Vec<&str> = ledger.as_array().unwrap().iter().map(|unit| unit["agent_id"].as_str().unwrap()).collect();
    owners.dedup();
    owners.sort_unstable();
    owners.dedup();
    assert_eq!(owners, ["hunter-1", "hunter-2"]);
}

#[test]
fn a_resume_keeps_the_critic_and_the_second_hunt() {
    let missing = json!({
        "surface": "src/api.ts#GET /admin", "boundary": "src/api.ts#guard", "subsystem": "packages/api",
        "attack_class": "ATTACK-CLASSES.md#Access control", "starting_paths": ["src/api.ts"],
        "selected_companion_blocks": [], "excluded_blocks": [], "reason": "no unit covers the admin route"
    });
    let first_critic = json!({ "when": [CRITIC, "after hunter wave 1."], "answer": { "missing_units": [missing], "reassign_ids": [] } });
    let first_hunter = json!({ "when": [HUNTER, "Your agent ID is hunter-1."], "answer": { "units": [hunted_unit("u1", "src/api.ts", &[]), hunted_unit("u2", "src/upload.ts", &[])], "candidates": [] } });
    let second_hunter = json!({ "when": [HUNTER, "Your agent ID is hunter-2."], "answer": { "units": [hunted_unit("u1", "src/api.ts", &[])], "candidates": [] } });
    let last_critic = json!({ "when": [CRITIC, "after hunter wave 2."], "answer": { "missing_units": [], "reassign_ids": [] } });
    let mut scan = paired("standard");
    let first = scan.run(&[recon(0.0), first_hunter, first_critic, second_hunter, at_the_usage_limit(last_critic.clone())]);
    assert_eq!(first["state"], "failed", "{first}");

    let result = scan.run(&[last_critic]);

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.started(), ["critic"]);
    assert_eq!(json_file(&result, "run-metadata.json")["critic_passes"], json!([{"wave": 1, "accepted": 1}, {"wave": 2, "accepted": 0}]));
}

#[test]
fn a_saved_scan_of_the_new_flow_is_not_resumed_while_that_flow_is_off() {
    let mut scan = stopped_in_check("standard");
    std::fs::write(scan.runner.home.join("settings.json"), OLD_FLOW).unwrap();

    let refused = scan.run(&[]);

    assert_eq!(refused["state"], "failed", "{refused}");
    let error = refused["error"].as_str().unwrap();
    assert!(error.contains("newScanFlow") && error.ends_with("Start a new Scan instead."), "{error}");
    assert!(scan.new_runs().is_empty());
    let asked = scan.runner.run(&["resume", "scan_r1"], "");
    let listed = scan.runner.run(&["status", "--json"], "");
    assert!(asked.code == 1 && asked.stderr.contains("newScanFlow"), "{}{}", asked.stdout, asked.stderr);
    assert!(!listed.stdout.contains(r#""resumable":true"#), "{}", listed.stdout);

    std::fs::write(scan.runner.home.join("settings.json"), NEW_FLOW).unwrap();
    let result = scan.run(&[rejected("fp-2")]);

    assert_eq!(result["state"], "succeeded", "the saved work is still there: {result}");
    assert_eq!(scan.started(), ["check fp-2"]);
}

#[test]
fn a_saved_scan_of_the_old_flow_resumes_in_the_old_flow_when_the_new_one_is_on() {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    runner.run(&["pair", CODE, "--yes"], "");
    let stubs = runner.stub_tools(&["claude", "node"]);
    engine.queue_job(support::job("scan_o1", ["phase=recon", "phase=hunt stop=crash", "phase=check", "phase=report"]));
    runner.run(&["run", "--once"], "");
    std::fs::write(runner.home.join("settings.json"), NEW_FLOW).unwrap();
    let mut job: Value = serde_json::from_str(&support::job("scan_o2", PHASES)).unwrap();
    job["resume"] = true.into();
    job["resumesScanId"] = "scan_o1".into();
    engine.queue_job(job.to_string());

    let output = runner.run(&["run", "--once"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    assert!(stubs.agent_runs().iter().all(|run| !run.has("--json-schema")));
}
