use crate::support;

use serde_json::{json, Value};
use support::{clean_critic, hunted_unit, job_with_profile, recon_entry, recon_rule, Engine, Runner, Stubs, CODE};

const PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];
const HUNTER: &str = "You are one hunter";

struct Scan {
    engine: Engine,
    runner: Runner,
    stubs: Stubs,
    job: Value,
}

fn staged(rules: &[Value]) -> Scan {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner.new_flow();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/api.ts", "export const users = 1;\n");
    stubs.script_agents(&[rules, &[clean_critic()]].concat());
    let job = serde_json::from_str(&job_with_profile("scan_h", "standard", PHASES)).unwrap();
    Scan { engine, runner, stubs, job }
}

impl Scan {
    fn run(&mut self) -> Value {
        self.engine.queue_job(self.job.to_string());
        self.runner.run(&["run", "--once"], "");
        self.engine.results().remove(0).1
    }

    fn hunters(&self) -> Vec<support::AgentRunGiven> {
        self.stubs.agent_runs().into_iter().filter(|run| run.prompt.starts_with(HUNTER)).collect()
    }
}

fn two_areas(cost: f64) -> Value {
    let mut rule = recon_rule(&[
        recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control"),
        recon_entry("src/api.ts#POST /users", "src/upload.ts", "Resource and file handling"),
    ]);
    rule["cost"] = json!(cost);
    rule
}

fn many_areas(count: usize) -> Value {
    let entries: Vec<Value> = (100..100 + count)
        .map(|n| {
            let mut entry = recon_entry(&format!("src/api.ts#GET /r{}", n / 10), "src/api.ts", "Access control");
            entry["boundary"] = json!(format!("src/api.ts#guard{n}"));
            entry
        })
        .collect();
    recon_rule(&entries)
}

fn covered(ids: &[&str]) -> Value {
    let units: Vec<Value> = ids.iter().map(|id| hunted_unit(id, "src/upload.ts", &[])).collect();
    json!({ "units": units, "candidates": [] })
}

fn short_ids(from: usize, to: usize) -> Vec<String> {
    (from..=to).map(|n| format!("u{n}")).collect()
}

fn covered_range(from: usize, to: usize) -> Value {
    let ids = short_ids(from, to);
    covered(&ids.iter().map(String::as_str).collect::<Vec<_>>())
}

fn hunter(marks: &[&str], answer: Value) -> Value {
    let mut when = vec![HUNTER.to_string()];
    when.extend(marks.iter().map(|mark| mark.to_string()));
    json!({ "when": when, "answer": answer })
}

fn lists(id: &str) -> String {
    format!("\"coverage_id\":\"{id}\",")
}

fn json_file(result: &Value, name: &str) -> Value {
    serde_json::from_str(result["files"][name].as_str().unwrap_or_else(|| panic!("no {name}: {result}"))).unwrap()
}

fn ledger(result: &Value) -> Vec<Value> {
    json_file(result, "coverage-ledger.json").as_array().unwrap().clone()
}

fn statuses(result: &Value) -> Vec<String> {
    ledger(result).iter().map(|unit| unit["status"].as_str().unwrap().to_string()).collect()
}

#[test]
fn recon_and_each_hunter_are_read_only_runs_and_the_runner_builds_the_ledger_from_their_answers() {
    let mut answer = covered(&["u1", "u2"]);
    answer["units"][0]["checks"][0]["agent_id"] = json!("somebody-else");
    answer["units"][0]["checks"][0]["method"] = json!("local");
    answer["units"][0]["checks"][0]["artifact"] = json!("agents/somebody-else/artifacts/x");
    answer["hardening"] = json!(["Name the upload limit in one place."]);
    let mut scan = staged(&[two_areas(0.5), hunter(&[], answer)]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let runs = scan.stubs.agent_runs();
    assert_eq!(runs.len(), 3, "one recon, one hunter and one critic, nothing to check");
    for run in &runs {
        let tools = if run.prompt.starts_with(HUNTER) { "" } else { "Read,Glob,Grep" };
        assert_eq!(run.value_of("--tools"), Some(tools), "{:?}", run.args);
        assert_eq!(run.value_of("--permission-mode"), Some("dontAsk"), "{:?}", run.args);
        assert!(run.has("--json-schema"), "{:?}", run.args);
    }
    for unit in ledger(&result) {
        assert_eq!((unit["status"].as_str(), unit["agent_id"].as_str()), (Some("covered"), Some("hunter-1")), "{unit}");
        assert!(unit["coverage_id"].as_str().unwrap().contains("::"), "the real ID, not the short one: {unit}");
        let check = &unit["local_checks"][0];
        assert_eq!((check["agent_id"].as_str(), check["method"].as_str()), (Some("hunter-1"), Some("source")), "{unit}");
        assert!(check["artifact"].is_null(), "{unit}");
    }
    let details = json_file(&result, "run-metadata.json");
    assert_eq!((details["profile"].as_str(), details["run_status"].as_str()), (Some("standard"), Some("complete")), "{details}");
    assert!(result["files"]["architecture.md"].as_str().unwrap().contains("An API with uploads."), "{result}");
    assert!(result["files"]["REPORT.md"].as_str().unwrap().contains("Name the upload limit in one place."), "{result}");
    let typed = elise_runner_core::ledger::read_ledger(result["files"]["coverage-ledger.json"].as_str().unwrap());
    assert_eq!(typed.map(|units| units.len()), Ok(2), "the Runner reads the ledger it wrote, hardening notes and all");
    let spent: Vec<&str> = result["usage"].as_array().unwrap().iter().map(|phase| phase["phase"].as_str().unwrap()).collect();
    assert_eq!(spent, ["recon", "hunt", "check"], "the run that names leads is part of the check");
}

#[test]
fn a_hunter_is_given_the_skills_rules_its_areas_their_code_and_the_earlier_problems() {
    let mut scan = staged(&[two_areas(0.0), hunter(&[], covered(&["u1", "u2"]))]);
    let problem = |title: &str| json!({"problems": [{"fingerprint": "fp-old", "title": title, "class": "x", "file": "src/upload.ts"}]});
    scan.job["handoverFiles"] = json!([
        {"name": "decided-problems.json", "content": problem("A person accepted this one").to_string()},
        {"name": "open-problems.json", "content": problem("This one is still open").to_string()},
    ]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let prompt = scan.hunters().remove(0).prompt;
    for part in [
        "Your agent ID is hunter-1",
        "READ THE CODE AT DEPTH",
        "## Candidate gate",
        "Verify that a caller cannot do something outside its authority",
        "An API with uploads.",
        "src/api.ts#POST /users",
        "export const upload = 1;",
        "A person accepted this one",
        "This one is still open",
        "One root cause that exposes several entry paths or effects is one candidate",
        "list its fingerprint on each of those units",
    ] {
        assert!(prompt.contains(part), "no {part:?} in the hunter's prompt: {prompt}");
    }
    assert!(!prompt.contains("%2Fupload"), "the hunter sees short IDs only: {prompt}");
}

const NO_FILES: &str = "You have no tool to open files";
const MORE_CODE: &str = "The earlier run asked for more code";
const GRANTED: &str = "Read,Glob,Grep";

fn needs_more_code(reason: &str) -> Value {
    json!({ "needs_more_code": { "reason": reason } })
}

fn tools_of_hunters(scan: &Scan) -> Vec<String> {
    scan.hunters().iter().map(|run| run.value_of("--tools").unwrap_or("none").to_string()).collect()
}

#[test]
fn a_hunter_that_needs_more_code_gets_one_more_run_that_may_read_and_search_files() {
    let mut scan = staged(&[
        two_areas(0.0),
        hunter(&[NO_FILES], needs_more_code("the guard is in a file that is not in the prompt")),
        hunter(&[MORE_CODE], covered(&["u1", "u2"])),
    ]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(tools_of_hunters(&scan), ["", GRANTED]);
    let second = &scan.hunters()[1].prompt;
    assert!(second.contains("the guard is in a file that is not in the prompt"), "{second}");
    assert!(second.contains("export const upload = 1;"), "{second}");
    assert_eq!(statuses(&result), ["covered", "covered"]);
}

#[test]
fn the_run_with_files_that_follows_a_request_for_more_code_still_has_its_retry_for_a_bad_answer() {
    let mut scan = staged(&[
        two_areas(0.0),
        hunter(&[NO_FILES], needs_more_code("one more file")),
        hunter(&[MORE_CODE, "was refused"], covered(&["u1", "u2"])),
        hunter(&[MORE_CODE], json!({"units": []})),
    ]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(tools_of_hunters(&scan), ["", GRANTED, GRANTED], "one run without files, one with files, and its retry");
    assert_eq!(statuses(&result), ["covered", "covered"]);
}

#[test]
fn a_place_whose_run_with_files_gives_no_usable_answer_twice_is_not_covered() {
    let mut scan =
        staged(&[two_areas(0.0), hunter(&[NO_FILES], needs_more_code("one more file")), hunter(&[MORE_CODE], json!({"units": []}))]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.hunters().len(), 3);
    assert_eq!(statuses(&result), ["deferred", "deferred"]);
    assert_eq!(json_file(&result, "run-metadata.json")["incomplete_reason"], "area_not_checked");
}

#[test]
fn code_that_does_not_fit_the_prompt_goes_straight_to_a_run_with_files() {
    let mut scan = staged(&[two_areas(0.0), hunter(&[], covered(&["u1", "u2"]))]);
    scan.stubs.repo_file("src/upload.ts", &"export const upload = 1;\n".repeat(2000));

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(tools_of_hunters(&scan), [GRANTED]);
    assert!(!scan.hunters()[0].prompt.contains(NO_FILES), "{}", scan.hunters()[0].prompt);
    assert_eq!(statuses(&result), ["covered", "covered"]);
}

#[test]
fn places_that_fit_the_prompt_one_by_one_but_not_together_keep_their_own_hunter_without_files() {
    let places = recon_rule(&[
        recon_entry("src/a.ts#GET /a", "src/a.ts", "Access control"),
        recon_entry("src/b.ts#GET /b", "src/b.ts", "Access control"),
    ]);
    let answer = |id: &str, file: &str| json!({ "units": [hunted_unit(id, file, &[])], "candidates": [] });
    let mut scan =
        staged(&[places, hunter(&[NO_FILES, "GET /a"], answer("u1", "src/a.ts")), hunter(&[NO_FILES, "GET /b"], answer("u2", "src/b.ts"))]);
    scan.stubs.repo_file("src/a.ts", &"export const a = 1;\n".repeat(1000));
    scan.stubs.repo_file("src/b.ts", &"export const b = 1;\n".repeat(1000));

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(tools_of_hunters(&scan), ["", ""], "one hunter for each place, none with files");
}

#[test]
fn small_places_share_one_hunter_that_has_no_files() {
    let places = recon_rule(&[
        recon_entry("src/a.ts#GET /a", "src/a.ts", "Access control"),
        recon_entry("src/b.ts#GET /b", "src/b.ts", "Access control"),
    ]);
    let both = json!({ "units": [hunted_unit("u1", "src/a.ts", &[]), hunted_unit("u2", "src/b.ts", &[])], "candidates": [] });
    let mut scan = staged(&[places, hunter(&[NO_FILES], both)]);
    scan.stubs.repo_file("src/a.ts", "export const a = 1;\n");
    scan.stubs.repo_file("src/b.ts", "export const b = 1;\n");

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(tools_of_hunters(&scan), [""]);
    assert_eq!(statuses(&result), ["covered", "covered"]);
}

#[test]
fn an_unknown_short_id_is_a_bad_answer_that_is_asked_for_again() {
    let mut scan = staged(&[two_areas(0.0), hunter(&["was refused", "u9"], covered(&["u1", "u2"])), hunter(&[], covered(&["u1", "u9"]))]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.hunters().len(), 2);
    assert_eq!(statuses(&result), ["covered", "covered"]);
}

#[test]
fn one_failed_group_defers_its_areas_and_keeps_the_other_groups_results() {
    let mut scan = staged(&[many_areas(20), hunter(&[&lists("u1")], covered_range(1, 10)), hunter(&[&lists("u11")], json!({"units": []}))]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.hunters().len(), 3, "one retry for the failed group only");
    let found = statuses(&result);
    assert_eq!(found.iter().filter(|status| *status == "covered").count(), 10, "{found:?}");
    assert_eq!(found.iter().filter(|status| *status == "deferred").count(), 10, "{found:?}");
    let left = ledger(&result).into_iter().find(|unit| unit["status"] == "deferred").unwrap();
    assert!(left["unresolved"][0].as_str().unwrap().starts_with("area_not_checked:"), "{left}");
    assert_eq!(json_file(&result, "run-metadata.json")["incomplete_reason"], "area_not_checked");
    assert!(result["files"]["REPORT.md"].as_str().unwrap().starts_with("# Security audit report"), "{result}");
}

#[test]
fn the_recon_run_may_spend_forty_percent_of_the_cap_as_leads_are_read_beside_it() {
    let mut scan = staged(&[two_areas(0.0), hunter(&[], covered(&["u1", "u2"]))]);

    scan.run();

    assert_eq!(scan.stubs.agent_runs()[0].value_of("--max-budget-usd"), Some("4.8"));
}

#[test]
fn hunting_leaves_thirty_percent_of_the_pool_for_the_check() {
    let mut scan = staged(&[two_areas(8.0), hunter(&[], covered(&["u1", "u2"]))]);

    scan.run();

    let budget: f64 = scan.hunters()[0].value_of("--max-budget-usd").unwrap().parse().unwrap();
    assert!(budget > 0.0 && budget <= 0.4 + 1e-9, "of a $12 Pool, $8 is spent and $3.60 kept: {budget}");
}

#[test]
fn a_hunter_that_is_alone_may_spend_the_hunt_money_but_for_the_least_a_retry_needs() {
    let mut scan = staged(&[two_areas(0.0), hunter(&[], covered(&["u1", "u2"]))]);

    scan.run();

    assert_eq!(scan.hunters()[0].value_of("--max-budget-usd"), Some("7.9"), "of the $8.40 hunting may use");
}

#[test]
fn a_hunt_with_only_the_kept_money_left_starts_no_hunter_and_says_the_money_ran_out() {
    let mut scan = staged(&[two_areas(9.0)]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert!(scan.hunters().is_empty());
    assert_eq!(ledger(&result)[0]["unresolved"][0], "money_exhausted");
    assert!(result["files"]["REPORT.md"].as_str().unwrap().starts_with("PARTIAL: money ran out; 2 units were not covered."), "{result}");
}

#[test]
fn a_stuck_hunter_is_stopped_tried_once_more_and_its_areas_deferred() {
    let mut stuck = hunter(&[], Value::Null);
    stuck["wait"] = json!(true);
    let mut scan = staged(&[two_areas(0.0), stuck]);
    scan.runner.env.push(("ELISE_PHASE_MINUTE_MS", "100".to_string()));

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.hunters().len(), 2);
    assert_eq!(statuses(&result), ["deferred", "deferred"]);
    assert!(result["files"]["REPORT.md"].as_str().unwrap().contains("stopped after 15 minutes"), "{result}");
}

#[test]
fn the_hunt_keeps_its_own_time_limit_and_what_was_hunted_in_time() {
    let mut stuck = hunter(&[], Value::Null);
    stuck["wait"] = json!(true);
    let mut scan = staged(&[many_areas(100), hunter(&[&lists("u1")], covered_range(1, 10)), stuck]);
    scan.runner.env.push(("ELISE_PHASE_MINUTE_MS", "1000".to_string()));

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert!(result["files"]["REPORT.md"].as_str().unwrap().starts_with("PARTIAL: a phase ran out of time;"), "{result}");
    assert_eq!(statuses(&result).iter().filter(|status| *status == "covered").count(), 10, "{result}");
}

#[test]
fn a_candidate_reaches_the_check_once_however_often_it_was_copied() {
    let candidate = json!({"fingerprint": "fp-1", "class": "injection", "function": "fp-1", "proposed_verdict": "confirmed", "title": "Upload accepts any type", "trace": [{"kind": "sink", "file": "src/upload.ts", "line": 1, "scope": "upload", "description": "the write"}]});
    let units = json!([hunted_unit("u1", "src/api.ts", &[]), hunted_unit("u2", "src/upload.ts", &["fp-1"])]);
    let answer = json!({"units": units, "candidates": [candidate, candidate]});
    let checker = json!({"when": ["Candidate fingerprint: fp-1\n"], "text": "no"});
    let mut scan = staged(&[two_areas(0.0), hunter(&[], answer), checker]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let checks: Vec<String> =
        scan.stubs.agent_runs().iter().filter(|run| run.prompt.starts_with("You are one checker")).map(|run| run.prompt.clone()).collect();
    assert_eq!(checks.len(), 2, "one checker and its retry");
    assert_eq!(checks[0].matches("\"proposed_verdict\":\"confirmed\"").count(), 1, "{}", checks[0]);
}

#[test]
fn a_candidate_at_a_line_the_file_does_not_have_is_a_bad_answer() {
    let candidate = json!({"fingerprint": "fp-1", "class": "injection", "function": "fp-1", "proposed_verdict": "confirmed", "title": "t", "trace": [{"kind": "sink", "file": "src/upload.ts", "line": 40, "scope": "upload", "description": "d"}]});
    let units = json!([hunted_unit("u1", "src/api.ts", &[]), hunted_unit("u2", "src/upload.ts", &["fp-1"])]);
    let mut scan = staged(&[
        two_areas(0.0),
        hunter(&["was refused", "has no line 40"], covered(&["u1", "u2"])),
        hunter(&[], json!({"units": units, "candidates": [candidate]})),
    ]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.hunters().len(), 2);
    assert_eq!(statuses(&result), ["covered", "covered"]);
}

#[test]
fn only_the_bad_unit_is_asked_for_again_and_the_good_one_is_kept() {
    let mut bad = hunted_unit("u2", "src/upload.ts", &[]);
    bad["checks"][0]["reviewed_paths"] = json!(["src/gone.ts"]);
    let first = json!({ "units": [hunted_unit("u1", "src/api.ts", &[]), bad], "candidates": [] });
    let mut scan = staged(&[two_areas(0.0), hunter(&["was refused", "src/gone.ts"], covered(&["u2"])), hunter(&[], first)]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    let hunters = scan.hunters();
    assert_eq!(hunters.len(), 2);
    assert!(!hunters[1].prompt.contains(&lists("u1")) && hunters[1].prompt.contains(&lists("u2")), "{}", hunters[1].prompt);
    assert_eq!(statuses(&result), ["covered", "covered"]);
    let mut owners: Vec<String> = ledger(&result).iter().map(|unit| unit["agent_id"].as_str().unwrap().to_string()).collect();
    owners.sort();
    assert_eq!(owners, ["hunter-1", "hunter-2"], "the good unit keeps its first hunter");
}

#[test]
fn a_short_candidate_with_a_quote_of_another_file_is_checked_and_costs_no_second_hunter() {
    let found = json!({ "fingerprint": "fp-1", "class": "injection", "file": "src/upload.ts", "line": 1, "function": "save", "quote": "words of another file", "why": "Any type is stored" });
    let units = json!([
        { "coverage_id": "u1", "disposition": "covered", "reviewed_paths": ["src/api.ts"], "invariant": "only admins", "result": "read" },
        { "coverage_id": "u2", "disposition": "candidate", "reviewed_paths": ["src/upload.ts"], "invariant": "only images", "result": "read", "candidate_fingerprints": ["fp-1"] }
    ]);
    let checker = json!({ "when": ["Candidate fingerprint: fp-1\n"], "text": "no" });
    let mut scan = staged(&[two_areas(0.0), hunter(&[], json!({ "units": units, "candidates": [found] })), checker]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.hunters().len(), 1);
    assert!(scan.stubs.agent_runs().iter().any(|run| run.prompt.contains("Candidate fingerprint: fp-1\n")), "it gets its check");
}

#[test]
fn a_candidate_without_a_class_of_the_list_is_a_bad_answer() {
    let mut candidate = json!({"fingerprint": "fp-1", "class": "injection", "function": "fp-1", "proposed_verdict": "confirmed", "title": "t", "trace": [{"kind": "sink", "file": "src/upload.ts", "line": 1, "scope": "upload", "description": "d"}]});
    candidate.as_object_mut().unwrap().remove("class");
    let units = json!([hunted_unit("u1", "src/api.ts", &[]), hunted_unit("u2", "src/upload.ts", &["fp-1"])]);
    let mut scan = staged(&[
        two_areas(0.0),
        hunter(&["was refused", "class must be one of"], covered(&["u1", "u2"])),
        hunter(&[], json!({"units": units, "candidates": [candidate]})),
    ]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.hunters().len(), 2);
    assert_eq!(statuses(&result), ["covered", "covered"]);
}

#[test]
fn a_recon_that_gives_no_usable_answer_twice_fails_the_scan() {
    let mut scan = staged(&[recon_rule(&[recon_entry("src/gone.ts#GET /", "src/gone.ts", "Injection")])]);

    let result = scan.run();

    assert_eq!(result["state"], "failed", "{result}");
    assert_eq!(scan.stubs.agent_runs().len(), 2);
    assert!(result["error"].as_str().unwrap().contains("src/gone.ts"), "{result}");
    let settings = std::fs::read_to_string(scan.stubs.work_folder("scan_h").join(".claude/settings.json")).unwrap();
    for rule in ["Read(./out/**)", "Read(./answers/**)", "Read(./*.log)"] {
        assert!(settings.contains(rule), "an Agent run may read other agents' work: {settings}");
    }
}

#[test]
fn a_recon_entry_that_stays_bad_is_left_out_and_named_while_the_rest_is_hunted() {
    let recon = recon_rule(&[
        recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control"),
        recon_entry("src/gone.ts#GET /", "src/gone.ts", "Injection"),
    ]);
    let mut scan = staged(&[recon, hunter(&[], covered(&["u1"]))]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(statuses(&result), ["covered"]);
    assert_eq!(json_file(&result, "run-metadata.json")["incomplete_reason"], "area_not_checked");
    assert!(result["files"]["REPORT.md"].as_str().unwrap().contains("src/gone.ts"), "{result}");
}

#[test]
fn a_bad_item_that_comes_back_costs_only_itself() {
    let candidate = |print: &str, line: u64| json!({"fingerprint": print, "class": "injection", "function": print, "proposed_verdict": "confirmed", "title": "t", "trace": [{"kind": "sink", "file": "src/upload.ts", "line": line, "scope": "upload", "description": "d"}]});
    let units = json!([hunted_unit("u1", "src/api.ts", &["fp-bad"]), hunted_unit("u2", "src/upload.ts", &["fp-good"])]);
    let answer =
        json!({"units": units, "candidates": [candidate("fp-bad", 40), candidate("fp-good", 1)], "uncovered": [{"area": "no surface"}]});
    let checker = json!({"when": ["You are one checker"], "text": "no"});
    let mut scan = staged(&[two_areas(0.0), hunter(&[], answer), checker]);

    let result = scan.run();

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.hunters().len(), 2, "one retry");
    assert!(scan.hunters()[1].prompt.contains("was refused"));
    let mut found = statuses(&result);
    found.sort();
    assert_eq!(found.iter().filter(|status| *status == "deferred").count(), 2, "{found:?}");
    let checked: Vec<String> =
        scan.stubs.agent_runs().into_iter().map(|run| run.prompt).filter(|prompt| prompt.starts_with("You are one checker")).collect();
    assert!(checked.iter().all(|prompt| prompt.contains("fp-good")) && !checked.is_empty(), "{checked:?}");
    let report = result["files"]["REPORT.md"].as_str().unwrap();
    assert!(report.contains("fp-bad") && report.contains("uncovered\\[0\\]"), "{report}");
}
