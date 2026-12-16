mod support;

use serde_json::{json, Value};
use support::{clean_critic, hunted_unit, job_at, recon_entry, recon_rule, AgentRunGiven, Engine, Runner, Stubs, CODE, REPO_URL};

const PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];

struct Scan {
    engine: Engine,
    runner: Runner,
    stubs: Stubs,
}

fn paired() -> Scan {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner.new_flow();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/api.ts", "export const users = 1;\n");
    let hunted = json!({ "units": [hunted_unit("u1", "src/api.ts", &[])], "candidates": [] });
    stubs.script_agents(&[
        recon_rule(&[recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control")]),
        json!({ "when": ["You are one hunter"], "answer": hunted }),
        clean_critic(),
    ]);
    Scan { engine, runner, stubs }
}

impl Scan {
    fn own_settings(&self, settings: Value) {
        let folder = self.runner.claude_config();
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("settings.json"), settings.to_string()).unwrap();
    }

    fn claude_resolves_to(&self, model: &str) {
        std::fs::write(self.stubs.record.join("claude-model"), model).unwrap();
    }

    fn run(&mut self, named: Option<&str>) -> Value {
        let mut job: Value = serde_json::from_str(&job_at("scan_m", REPO_URL, PHASES)).unwrap();
        let fields = job.as_object_mut().unwrap();
        fields.remove("model");
        fields.remove("profile");
        if let Some(named) = named {
            job["model"] = named.into();
        }
        self.engine.queue_job(job.to_string());
        self.runner.run(&["run", "--once"], "");
        self.engine.results().pop().expect("a result was sent").1
    }
}

fn given<'a>(run: &'a AgentRunGiven, flag: &str) -> Vec<&'a str> {
    run.args.windows(2).filter(|pair| pair[0] == flag).map(|pair| pair[1].as_str()).collect()
}

fn each_run_got(scan: &Scan, model: &str) {
    let runs = scan.stubs.agent_runs();
    assert!(!runs.is_empty(), "no Agent run started");
    for run in &runs {
        assert_eq!((given(run, "--model"), given(run, "--effort")), (vec![model], vec!["high"]), "{:?}", run.args);
    }
}

#[test]
fn the_model_named_for_the_scan_comes_before_the_persons_own() {
    let mut scan = paired();
    scan.own_settings(json!({ "model": "opus" }));

    scan.run(Some("claude-haiku-5-5"));

    each_run_got(&scan, "claude-haiku-5-5");
}

#[test]
fn with_no_model_named_the_persons_own_setting_is_used() {
    let mut scan = paired();
    scan.own_settings(json!({ "model": "opus[1m]", "effortLevel": "low", "permissions": { "allow": ["Bash"] } }));

    let result = scan.run(None);

    assert_eq!(result["state"], "succeeded", "{result}");
    each_run_got(&scan, "opus[1m]");
    assert_eq!(scan.engine.claims().last().unwrap()["ownModel"], true);
}

#[test]
fn with_no_model_anywhere_claude_code_is_asked_for_its_default() {
    let mut scan = paired();

    scan.run(None);

    each_run_got(&scan, "default");
}

#[test]
fn the_scanned_repos_settings_do_not_choose_the_model() {
    let mut scan = paired();
    scan.own_settings(json!({ "model": "opus" }));
    scan.stubs.repo_file(".claude/settings.json", r#"{"model":"claude-haiku-5-5","env":{"ANTHROPIC_MODEL":"haiku"}}"#);

    scan.run(None);

    each_run_got(&scan, "opus");
}

#[test]
fn a_model_that_cannot_run_at_high_stops_the_scan_before_the_first_agent_run() {
    let mut scan = paired();
    scan.own_settings(json!({ "model": "claude-sonnet-4-5" }));

    let result = scan.run(None);

    assert_eq!(result["state"], "failed", "{result}");
    assert!(result["error"].as_str().unwrap().contains("claude-sonnet-4-5"), "{result}");
    assert!(scan.stubs.agent_runs().is_empty());
}

#[test]
fn the_result_names_the_model_claude_code_reported_and_later_runs_keep_it() {
    let mut scan = paired();
    scan.claude_resolves_to("claude-opus-5-5");

    let result = scan.run(None);

    assert_eq!((result["state"].clone(), result["model"].clone()), (json!("succeeded"), json!("claude-opus-5-5")), "{result}");
    let runs = scan.stubs.agent_runs();
    let models: Vec<Vec<&str>> = runs.iter().map(|run| given(run, "--model")).collect();
    assert_eq!(models[0], ["default"]);
    assert!(models.len() > 1 && models[1..].iter().all(|model| *model == ["claude-opus-5-5"]), "{models:?}");
}

#[test]
fn a_default_that_turns_out_unable_to_run_at_high_fails_the_scan_after_that_run() {
    let mut scan = paired();
    scan.claude_resolves_to("claude-sonnet-4-5");

    let result = scan.run(None);

    assert_eq!((result["state"].clone(), result["model"].clone()), (json!("failed"), json!("claude-sonnet-4-5")), "{result}");
    assert_eq!(scan.stubs.agent_runs().len(), 1);
}
