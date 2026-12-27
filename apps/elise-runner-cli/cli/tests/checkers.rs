use crate::support;

use serde_json::{json, Value};
use support::{
    apart_rule, candidate, clean_critic, facts_answer, hunted_unit, job_with_profile, merge_rule, numbered_lines, recon_entry, recon_rule,
    Engine, Runner, Stubs, CODE, MERGE,
};

const UPLOAD: &str = "u2";
const ACCESS: &str = "u1";
const PHASES: [&str; 4] = ["phase=recon", "phase=hunt", "phase=check", "phase=report"];

fn hunted(id: &str, fingerprints: &[&str]) -> Value {
    hunted_unit(id, "src/upload.ts", fingerprints)
}

fn confirmed(fingerprint: &str, line: u64) -> Value {
    json!({
        "verdict": "confirmed", "fingerprint": fingerprint, "title": "Upload accepts any type", "description": "Any file is stored.",
        "root_cause": "No type check.", "intended_behavior": "Only images are stored.",
        "plain": {
            "summary": "Anyone can upload any kind of file.", "who": "Any signed-in user",
            "what_happens": "A user could store files that are not pictures.", "fix": "Only accept picture files."
        },
        "fix_at": 0,
        "trace": [{"kind": "sink", "label": "File is saved", "file": "src/upload.ts", "line": line, "scope": "upload", "description": "the write"}],
        "evidence": [{"file": "src/upload.ts", "line": 1, "description": "no check"}], "conditions": [],
        "execution": {"attacker_perspective": "a signed-in user", "payloads": ["a text file"], "instructions": ["Upload the file."], "observed_result": "The source writes the file with no type check. Read, not run."},
        "remediation": {"strategy": "Check the type before the write."},
        "severity": {"likelihood": {"score": "high", "reason": "any user"}, "impact": {"score": "high", "reason": "stored content"}, "overall_severity": "high"},
        "confidence": {"score": "medium", "reason": "source only"}
    })
}

fn rejected(fingerprint: &str) -> Value {
    json!({
        "verdict": "rejected", "fingerprint": fingerprint, "title": "Not a problem", "description": "A claim.", "claimed_root_cause": "A cause.",
        "trace": [{"kind": "sink", "file": "src/upload.ts", "line": 1, "scope": "upload", "description": "the write"}],
        "evidence": [{"file": "src/upload.ts", "line": 1, "description": "the check"}], "reason": "The type is checked."
    })
}

fn about(fingerprint: &str) -> String {
    format!("Candidate fingerprint: {fingerprint}\n")
}

fn checked(fingerprint: &str, record: Value) -> Value {
    json!({"when": [about(fingerprint)], "answer": facts_answer(record)})
}

fn with(mut rule: Value, field: &str, value: Value) -> Value {
    rule[field] = value;
    rule
}

struct Scan {
    engine: Engine,
    runner: Runner,
    stubs: Stubs,
    answer: Value,
    rules: Vec<Value>,
    merge: Value,
    open: Vec<&'static str>,
    decided: Vec<&'static str>,
    checked_before: Option<Value>,
}

fn staged(mut units: Vec<Value>, candidates: Value, rules: &[Value]) -> Scan {
    let engine = Engine::start();
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    runner.new_flow();
    let stubs = runner.stub_tools(&["claude", "real-node"]);
    stubs.repo_file("src/api.ts", "export const users = 1;\n");
    stubs.repo_file("src/upload.ts", &numbered_lines());
    stubs.repo_file("elsewhere.ts", &numbered_lines());
    if !units.iter().any(|unit| unit["coverage_id"] == ACCESS) {
        units.push(hunted_unit(ACCESS, "src/api.ts", &[]));
    }
    let named: Vec<&str> = candidates.as_array().unwrap().iter().filter_map(|record| record["fingerprint"].as_str()).collect();
    let merge = apart_rule(&named);
    let answer = json!({ "units": units, "candidates": candidates });
    Scan { engine, runner, stubs, answer, rules: rules.to_vec(), merge, open: Vec::new(), decided: Vec::new(), checked_before: None }
}

fn two_candidates(rules: &[Value]) -> Scan {
    staged(vec![hunted(UPLOAD, &["fp-1"]), hunted(ACCESS, &["fp-2"])], json!([candidate("fp-1"), candidate("fp-2")]), rules)
}

fn many_candidates(count: usize, rules: &[Value]) -> Scan {
    let names: Vec<String> = (10..10 + count).map(|n| format!("fp-{n}")).collect();
    let fingerprints: Vec<&str> = names.iter().map(String::as_str).collect();
    staged(vec![hunted(UPLOAD, &fingerprints)], names.iter().map(|name| candidate(name)).collect(), rules)
}

impl Scan {
    fn run(&mut self, profile: &str) -> Value {
        self.run_spending(profile, 0.0, 0.0)
    }

    fn queue(&mut self, profile: &str, recon_cost: f64, hunt_cost: f64) {
        let mut recon = recon_rule(&[
            recon_entry("src/api.ts#POST /users", "src/api.ts", "Access control"),
            recon_entry("src/api.ts#POST /users", "src/upload.ts", "Resource and file handling"),
        ]);
        recon["cost"] = json!(recon_cost);
        let hunter = json!({ "when": ["You are one hunter"], "answer": self.answer, "cost": hunt_cost });
        let rules: Vec<Value> = [recon, hunter, clean_critic(), self.merge.clone()].into_iter().chain(self.rules.iter().cloned()).collect();
        self.stubs.script_agents(&rules);
        let mut job: Value = serde_json::from_str(&job_with_profile("scan_c", profile, PHASES)).unwrap();
        let handed = [("open-problems.json", &self.open), ("decided-problems.json", &self.decided)];
        let mut files: Vec<Value> = handed
            .into_iter()
            .filter(|(_, prints)| !prints.is_empty())
            .map(|(name, prints)| {
                let problems: Vec<Value> = prints.iter().map(|print| open_problem(print)).collect();
                json!({"name": name, "content": json!({"problems": problems}).to_string()})
            })
            .collect();
        if let Some(before) = &self.checked_before {
            files.push(json!({"name": "checked-statuses.json", "content": before.to_string()}));
        }
        job["handoverFiles"] = json!(files);
        self.engine.queue_job(job.to_string());
    }

    fn run_spending(&mut self, profile: &str, recon_cost: f64, hunt_cost: f64) -> Value {
        self.queue(profile, recon_cost, hunt_cost);
        self.runner.run(&["run", "--once"], "");
        self.engine.results().remove(0).1
    }

    fn checker_runs(&self) -> Vec<support::AgentRunGiven> {
        self.runs_starting("You are one checker")
    }

    fn merge_runs(&self) -> Vec<support::AgentRunGiven> {
        self.runs_starting(MERGE)
    }

    fn open_runs(&self) -> Vec<support::AgentRunGiven> {
        self.runs_starting(LOOK_AGAIN)
    }

    fn runs_starting(&self, with: &str) -> Vec<support::AgentRunGiven> {
        self.stubs.agent_runs().into_iter().filter(|run| run.prompt.starts_with(with)).collect()
    }
}

const LOOK_AGAIN: &str = "You look again at one open problem";

fn open_problem(fingerprint: &str) -> Value {
    json!({"fingerprint": fingerprint, "title": format!("Earlier problem {fingerprint}"), "class": "x", "file": "src/upload.ts", "severity": "high"})
}

fn looked(fingerprint: &str, answer: &str) -> Value {
    json!({"when": [LOOK_AGAIN, format!("Open problem fingerprint: {fingerprint}\n")], "answer": {"fingerprint": fingerprint, "answer": answer}})
}

fn judged(fingerprints: &[&str], same: &str) -> Value {
    merge_rule(json!([{"fingerprints": fingerprints, "same": same, "reason": "read both"}]))
}

fn at_one_place(fingerprint: &str, verdict: &str) -> Value {
    let mut copy = candidate(fingerprint);
    copy["trace"][0]["line"] = json!(1);
    copy["proposed_verdict"] = json!(verdict);
    copy
}

fn decisions(result: &Value) -> Vec<(String, String, Vec<String>)> {
    let text = |value: &Value| value.as_str().unwrap_or_default().to_string();
    let named = |value: &Value| value.as_array().unwrap().iter().map(text).collect();
    let recorded = json_file(result, "run-metadata.json")["merge_decisions"].clone();
    recorded.as_array().unwrap().iter().map(|entry| (text(&entry["by"]), text(&entry["same"]), named(&entry["fingerprints"]))).collect()
}

fn decision(by: &str, same: &str, fingerprints: &[&str]) -> (String, String, Vec<String>) {
    (by.to_string(), same.to_string(), fingerprints.iter().map(|print| print.to_string()).collect())
}

#[test]
fn candidates_on_the_same_code_path_are_checked_once_and_the_scan_records_it() {
    let candidates =
        json!([at_one_place("fp-1", "confirmed"), at_one_place("fp-2", "confirmed"), at_one_place("fp-3", "needs_validation")]);
    let rules = [checked("fp-1", confirmed("fp-1", 1)), checked("fp-2", confirmed("fp-2", 1)), checked("fp-3", rejected("fp-3"))];
    let mut scan = staged(vec![hunted(UPLOAD, &["fp-1", "fp-3"]), hunted(ACCESS, &["fp-2"])], candidates, &rules);
    scan.merge = judged(&["fp-1", "fp-3"], "no");

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(
        scan.checker_runs().len(),
        3,
        "only exact copies wait for one check: close candidates are checked at once and folded at the end"
    );
    assert_eq!(unit(&result, ACCESS)["result_fingerprints"], json!(["fp-1"]));
    assert_eq!(verdicts(&result), pairs(&[("fp-1", "confirmed"), ("fp-3", "rejected")]));
    assert_eq!(decisions(&result), [decision("code", "yes", &["fp-1", "fp-2"]), decision("merge-1", "no", &["fp-1", "fp-3"])]);
    assert_eq!(json_file(&result, "run-metadata.json")["merge_decisions"][1]["reason"], "read both");
}

#[test]
fn candidates_of_one_class_file_and_function_are_one_finding_with_every_location() {
    let same = |fingerprint: &str| with(candidate(fingerprint), "function", json!("save"));
    let candidates = json!([same("fp-1"), same("fp-2"), candidate("fp-3")]);
    let rules = [checked("fp-1", confirmed("fp-1", 1)), checked("fp-3", confirmed("fp-3", 3))];
    let mut scan = staged(vec![hunted(UPLOAD, &["fp-1"]), hunted(ACCESS, &["fp-2", "fp-3"])], candidates, &rules);
    scan.merge = judged(&["fp-1", "fp-3"], "no");

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.checker_runs().len(), 2, "fp-2 is fp-1 again");
    assert_eq!(unit(&result, ACCESS)["result_fingerprints"], json!(["fp-1", "fp-3"]));
    assert_eq!(verdicts(&result), pairs(&[("fp-1", "confirmed"), ("fp-3", "confirmed")]));
    assert_eq!(decisions(&result)[0], decision("code", "yes", &["fp-1", "fp-2"]));
    let runs = scan.checker_runs();
    let prompt = &runs.iter().find(|run| run.prompt.contains(&about("fp-1"))).unwrap().prompt;
    assert!(prompt.contains("\"line\":1") && prompt.contains("\"line\":2"), "both places reach the checker: {prompt}");
    let saved = json_file(&result, "findings.json");
    let first = saved.as_array().unwrap().iter().find(|record| record["fingerprint"] == "fp-1").unwrap();
    assert_eq!(first["identity"], json!({"class": "injection", "file": "src/upload.ts", "function": "save"}));
}

#[test]
fn a_copy_of_a_decided_problem_takes_its_id() {
    let candidates = json!([at_one_place("fp-1", "confirmed"), at_one_place("fp-2", "confirmed")]);
    let rules = [checked("fp-1", confirmed("fp-1", 1)), checked("fp-2", confirmed("fp-2", 1))];
    let mut scan = staged(vec![hunted(UPLOAD, &["fp-1", "fp-2"])], candidates, &rules);
    scan.decided = vec!["fp-2"];

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.checker_runs().len(), 2);
    assert_eq!(verdicts(&result), pairs(&[("fp-2", "confirmed")]));
}

#[test]
fn a_merge_answer_that_skips_an_overlap_is_asked_again_and_then_only_its_decisions_apply() {
    let rules = [checked("fp-1", confirmed("fp-1", 1)), checked("fp-3", rejected("fp-3"))];
    let candidates = json!([candidate("fp-1"), candidate("fp-2"), candidate("fp-3")]);
    let mut scan = staged(vec![hunted(UPLOAD, &["fp-1", "fp-2", "fp-3"])], candidates, &rules);
    scan.merge = judged(&["fp-1", "fp-2"], "yes");

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    let merges = scan.merge_runs();
    assert_eq!(merges.len(), 2);
    assert!(merges[1].prompt.contains("no entry decides fp-3"), "{}", merges[1].prompt);
    assert_eq!(verdicts(&result), pairs(&[("fp-1", "confirmed"), ("fp-3", "rejected")]));
    assert_eq!(decisions(&result), [decision("merge-1", "yes", &["fp-1", "fp-2"]), decision("merge-1", "not_decided", &["fp-3"])]);
    assert_eq!(json_file(&result, "run-metadata.json")["run_status"], "complete");
}

#[test]
fn the_merge_run_never_folds_a_new_candidate_into_a_decided_problem() {
    let mut scan = two_candidates(&[checked("fp-1", confirmed("fp-1", 1)), checked("fp-2", confirmed("fp-2", 2))]);
    scan.merge = judged(&["fp-1", "fp-2"], "yes");
    scan.decided = vec!["fp-1"];

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(verdicts(&result), pairs(&[("fp-1", "confirmed"), ("fp-2", "confirmed")]));
    assert_eq!(json_file(&result, "run-metadata.json")["merge_decisions"][0]["decided_kept_apart"], json!(["fp-1"]));
}

#[test]
fn a_merge_entry_of_the_wrong_shape_or_that_contradicts_another_merges_nothing() {
    let yes = json!({"fingerprints": ["fp-1", "fp-2"], "same": "yes", "reason": "one cause"});
    let cases = [
        (json!([{"fingerprints": ["fp-1", "fp-2"], "same": "yes"}]), "reason"),
        (json!([{"fingerprints": ["fp-1", "fp-2"], "same": "yes", "reason": " "}]), "needs a reason"),
        (json!([{"fingerprints": ["fp-1", "fp-2"], "same": "yes", "reason": "r", "kept": "fp-2"}]), "unknown field"),
        (json!([{"fingerprints": ["fp-1", "fp-2", 7], "same": "yes", "reason": "r"}]), "invalid type"),
        (json!([{"fingerprints": ["fp-1", "fp-9"], "same": "yes", "reason": "r"}]), "fp-9"),
        (json!([yes, {"fingerprints": ["fp-1"], "same": "no", "reason": "r"}]), "fp-1 is in two entries"),
    ];
    for (entries, said) in cases {
        let mut scan = two_candidates(&[checked("fp-1", confirmed("fp-1", 1)), checked("fp-2", rejected("fp-2"))]);
        scan.merge = merge_rule(entries);

        let result = scan.run("standard");

        let merges = scan.merge_runs();
        assert!(merges[1].prompt.contains(said), "{said}: {}", merges[1].prompt);
        assert_eq!(verdicts(&result), pairs(&[("fp-1", "confirmed"), ("fp-2", "rejected")]), "{said}");
    }
}

#[test]
fn code_does_not_chain_candidates_whose_code_paths_differ() {
    let at = |fingerprint: &str, line: u64| {
        let mut one = candidate(fingerprint);
        one["trace"][0]["line"] = json!(line);
        one
    };
    let candidates = json!([at("fp-1", 1), at("fp-2", 1), at("fp-2", 2), at("fp-3", 2)]);
    let rules = [checked("fp-1", rejected("fp-1")), checked("fp-2", rejected("fp-2")), checked("fp-3", rejected("fp-3"))];
    let mut scan = staged(vec![hunted(UPLOAD, &["fp-1", "fp-2", "fp-3"])], candidates, &rules);
    scan.merge = judged(&["fp-1", "fp-2", "fp-3"], "no");

    scan.run("standard");

    assert_eq!(scan.checker_runs().len(), 3);
}

#[test]
fn a_decision_names_what_it_compared_and_the_merge_run_sees_every_record_in_a_bounded_prompt() {
    let mut long = candidate("fp-2");
    long["title"] = json!("Second title of fp-2");
    long["trace"] = (1..=30)
        .map(|line| json!({"kind": "sink", "file": "src/upload.ts", "line": line, "scope": "upload", "description": "d"}))
        .collect();
    let rules = [checked("fp-1", rejected("fp-1")), checked("fp-2", rejected("fp-2"))];
    let mut scan = staged(vec![hunted(UPLOAD, &["fp-1", "fp-2"])], json!([candidate("fp-1"), candidate("fp-2"), long]), &rules);
    scan.merge = judged(&["fp-1", "fp-2"], "no");

    let result = scan.run("standard");

    let prompt = &scan.merge_runs()[0].prompt;
    assert!(prompt.contains("Second title of fp-2"), "{prompt}");
    let line = prompt.lines().find(|line| line.contains(r#""fingerprint":"fp-2""#)).unwrap();
    assert!(line.matches("src/upload.ts:").count() <= 8, "{line}");
    let decisions = json_file(&result, "run-metadata.json")["merge_decisions"].clone();
    let compared = &decisions.as_array().unwrap().last().unwrap()["candidates"];
    assert_eq!(compared[0]["fingerprint"], "fp-1", "{decisions}");
    assert_eq!(compared[0]["title"], "Upload accepts any type", "{decisions}");
    assert_eq!(compared[0]["places"], json!(["src/upload.ts:1"]), "{decisions}");
}

fn open_answers(result: &Value) -> Vec<(String, String)> {
    let text = |value: &Value| value.as_str().unwrap().to_string();
    let checks = json_file(result, "open-problem-checks.json");
    checks["checks"].as_array().unwrap().iter().map(|check| (text(&check["fingerprint"]), text(&check["answer"]))).collect()
}

fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
    list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
}

#[test]
fn exact_copies_are_one_candidate_and_need_no_run_to_say_so() {
    let mut scan =
        staged(vec![hunted(UPLOAD, &["fp-1"])], json!([candidate("fp-1"), candidate("fp-1")]), &[checked("fp-1", confirmed("fp-1", 1))]);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert!(scan.merge_runs().is_empty());
    assert_eq!(scan.checker_runs().len(), 1);
    assert_eq!(verdicts(&result), pairs(&[("fp-1", "confirmed")]));
}

#[test]
fn candidates_that_share_a_file_are_judged_by_one_run_and_the_same_problem_is_checked_once() {
    let mut apart = candidate("fp-3");
    apart["trace"][0]["file"] = json!("elsewhere.ts");
    let mut scan = staged(
        vec![hunted(UPLOAD, &["fp-1", "fp-3"]), hunted(ACCESS, &["fp-2"])],
        json!([candidate("fp-1"), candidate("fp-2"), apart]),
        &[checked("fp-1", confirmed("fp-1", 1)), checked("fp-2", confirmed("fp-2", 1)), checked("fp-3", rejected("fp-3"))],
    );
    scan.merge = judged(&["fp-1", "fp-2"], "yes");

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    let merges = scan.merge_runs();
    assert_eq!(merges.len(), 1);
    assert_eq!(merges[0].value_of("--tools"), Some("Read,Glob,Grep"));
    assert!(merges[0].prompt.contains("fp-1") && merges[0].prompt.contains("fp-2"), "{}", merges[0].prompt);
    assert!(!merges[0].prompt.contains("fp-3"), "it shares no file: {}", merges[0].prompt);
    assert!(merges[0].prompt.contains("Related but independent missing controls use separate fingerprints"), "{}", merges[0].prompt);
    let checkers = scan.checker_runs();
    assert_eq!(checkers.len(), 3, "fp-2 was checked on its own before the merge run folded it into fp-1");
    assert_eq!(verdicts(&result), pairs(&[("fp-1", "confirmed"), ("fp-3", "rejected")]));
    assert_eq!(unit(&result, ACCESS)["result_fingerprints"], json!(["fp-1"]));
    assert_eq!(json_file(&result, "run-metadata.json")["run_status"], "complete");
}

#[test]
fn candidates_the_merge_run_is_not_sure_of_are_both_kept() {
    for said in ["unsure", "no"] {
        let mut scan = two_candidates(&[checked("fp-1", confirmed("fp-1", 1)), checked("fp-2", rejected("fp-2"))]);
        scan.merge = judged(&["fp-1", "fp-2"], said);

        let result = scan.run("standard");

        assert_eq!(scan.checker_runs().len(), 2, "{said}");
        assert_eq!(verdicts(&result), pairs(&[("fp-1", "confirmed"), ("fp-2", "rejected")]), "{said}");
    }
}

#[test]
fn a_rejection_with_an_empty_record_on_both_tries_is_completed_from_its_facts_and_the_candidate() {
    for empty in
        [json!({ "verdict": "rejected", "fingerprint": "fp-1", "trace": null, "evidence": null, "status_note": "no path" }), json!({})]
    {
        let mut answer = facts_answer(rejected("fp-1"));
        answer["record"] = empty.clone();
        let rules = [json!({ "when": ["Candidate fingerprint: fp-1\n"], "answer": answer })];
        let pointer = json!({ "fingerprint": "fp-1", "class": "injection", "file": "src/upload.ts", "line": 1, "quote": "line1 = 1", "why": "Any type is stored" });
        let mut scan = staged(vec![hunted(UPLOAD, &["fp-1"])], json!([pointer]), &rules);

        let result = scan.run("standard");

        assert_eq!(result["state"], "succeeded", "{empty}: {result}");
        assert_eq!(scan.checker_runs().len(), 2, "{empty}: the first empty record is asked for again");
        assert_eq!(verdicts(&result), pairs(&[("fp-1", "rejected")]), "{empty}");
        let record = json_file(&result, "findings.json")[0].clone();
        assert!(record["reason"].as_str().unwrap().contains("no place where an untrusted value enters"), "{record}");
        assert_eq!(json_file(&result, "run-metadata.json")["run_status"], "complete", "{empty}");
    }
}

#[test]
fn a_good_rejection_on_the_second_try_keeps_its_own_words() {
    let good = facts_answer(rejected("fp-1"));
    let mut bad = good.clone();
    bad["record"] = json!({});
    let first = json!({ "when": ["Candidate fingerprint: fp-1\n"], "answer": bad });
    let second = json!({ "when": ["Candidate fingerprint: fp-1\n", "was refused"], "answer": good });
    let mut scan = staged(vec![hunted(UPLOAD, &["fp-1"])], json!([candidate("fp-1")]), &[second, first]);

    let result = scan.run("standard");

    let record = json_file(&result, "findings.json")[0].clone();
    for field in ["title", "description", "claimed_root_cause", "trace", "evidence", "reason"] {
        assert_eq!(record[field], rejected("fp-1")[field], "{field}");
    }
}

#[test]
fn a_merge_run_that_fails_twice_keeps_every_candidate() {
    let mut scan = two_candidates(&[checked("fp-1", confirmed("fp-1", 1)), checked("fp-2", rejected("fp-2"))]);
    scan.merge = json!({"when": [MERGE], "text": "no"});

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.merge_runs().len(), 2, "one retry");
    assert!(scan.merge_runs()[1].prompt.contains("was refused"));
    assert_eq!(verdicts(&result), pairs(&[("fp-1", "confirmed"), ("fp-2", "rejected")]));
    assert_eq!(decisions(&result), [decision("merge-1", "no_usable_answer", &["fp-1", "fp-2"])]);
    assert_eq!(json_file(&result, "run-metadata.json")["run_status"], "complete", "no area was lost");
}

#[test]
fn an_open_problem_is_checked_once_whether_or_not_a_hunter_found_it_again() {
    let mut scan = two_candidates(&[
        checked("fp-1", confirmed("fp-1", 1)),
        checked("fp-2", rejected("fp-2")),
        looked("fp-old", "still_there"),
        looked("fp-fixed", "gone"),
        json!({"when": [LOOK_AGAIN, "Open problem fingerprint: fp-lost\n"], "text": "no"}),
    ]);
    scan.open = vec!["fp-1", "fp-2", "fp-old", "fp-fixed", "fp-lost"];

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.checker_runs().len(), 2);
    let again = scan.open_runs();
    assert_eq!(again.len(), 4, "one each for the two not found again, and one retry for the third");
    assert!(again.iter().all(|run| !run.prompt.contains("fingerprint: fp-1\n") && !run.prompt.contains("fingerprint: fp-2\n")));
    assert_eq!(again[0].value_of("--tools"), Some("Read,Glob,Grep"));
    assert!(again.iter().any(|run| run.prompt.contains("Earlier problem fp-old")));
    assert_eq!(
        open_answers(&result),
        pairs(&[("fp-1", "still_there"), ("fp-2", "gone"), ("fp-old", "still_there"), ("fp-fixed", "gone"), ("fp-lost", "not_reached")])
    );
    assert_eq!(verdicts(&result), pairs(&[("fp-1", "confirmed"), ("fp-2", "rejected")]), "a short check adds no finding");
    let details = json_file(&result, "run-metadata.json");
    assert_eq!((details["run_status"].as_str(), details["incomplete_reason"].as_str()), (Some("incomplete"), Some("area_not_checked")));
    assert!(result["files"]["REPORT.md"].as_str().unwrap().contains("open problem `fp-lost`"), "{result}");
}

#[test]
fn a_scan_that_finds_no_candidate_still_looks_again_at_every_open_problem() {
    let mut scan = staged(
        vec![hunted(UPLOAD, &[]), hunted(ACCESS, &[])],
        json!([]),
        &[
            looked("fp-old", "still_there"),
            looked("fp-fixed", "gone"),
            json!({"when": [LOOK_AGAIN, "Open problem fingerprint: fp-lost\n"], "text": "no"}),
        ],
    );
    scan.open = vec!["fp-old", "fp-fixed", "fp-lost"];

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert!(scan.checker_runs().is_empty());
    assert_eq!(scan.open_runs().len(), 4, "one each for the three, and one retry for the third");
    assert_eq!(open_answers(&result), pairs(&[("fp-old", "still_there"), ("fp-fixed", "gone"), ("fp-lost", "not_reached")]));
    let details = json_file(&result, "run-metadata.json");
    assert_eq!((details["run_status"].as_str(), details["incomplete_reason"].as_str()), (Some("incomplete"), Some("area_not_checked")));
}

#[test]
fn a_copy_of_an_open_problem_is_merged_into_it_and_never_the_other_way() {
    let mut scan = two_candidates(&[checked("fp-2", confirmed("fp-2", 1))]);
    scan.merge = judged(&["fp-1", "fp-2"], "yes");
    scan.open = vec!["fp-2"];

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(verdicts(&result), pairs(&[("fp-2", "confirmed")]));
    assert!(scan.open_runs().is_empty());
    assert_eq!(open_answers(&result), pairs(&[("fp-2", "still_there")]));
}

#[test]
fn an_open_problem_whose_candidate_got_no_checker_answer_is_not_reached() {
    let mut scan = two_candidates(&[json!({"when": [about("fp-1")], "text": "no"}), checked("fp-2", rejected("fp-2"))]);
    scan.open = vec!["fp-1"];

    let result = scan.run("standard");

    assert!(scan.open_runs().is_empty());
    assert_eq!(open_answers(&result), pairs(&[("fp-1", "not_reached")]));
}

fn json_file(result: &Value, name: &str) -> Value {
    serde_json::from_str(result["files"][name].as_str().unwrap_or_else(|| panic!("no {name}: {result}"))).unwrap()
}

fn unit(result: &Value, which: &str) -> Value {
    let (surface, class) = if which == UPLOAD {
        ("src/api.ts#POST /users", "Resource and file handling")
    } else {
        ("src/api.ts#POST /users", "Access control")
    };
    let ledger = json_file(result, "coverage-ledger.json");
    let found = ledger
        .as_array()
        .unwrap()
        .iter()
        .find(|unit| unit["surface"] == surface && unit["attack_class"].as_str().unwrap().ends_with(class));
    found.cloned().unwrap()
}

fn verdicts(result: &Value) -> Vec<(String, String)> {
    let text = |value: &Value| value.as_str().unwrap().to_string();
    json_file(result, "findings.json").as_array().unwrap().iter().map(|f| (text(&f["fingerprint"]), text(&f["verdict"]))).collect()
}

fn checkers(unit: &Value) -> Vec<String> {
    unit["local_checks"].as_array().unwrap().iter().map(|check| check["agent_id"].as_str().unwrap().to_string()).collect()
}

#[test]
fn each_candidate_gets_its_own_read_only_run_and_no_run_manages_the_check() {
    let mut scan = two_candidates(&[with(checked("fp-1", confirmed("fp-1", 1)), "cost", json!(0.5)), checked("fp-2", rejected("fp-2"))]);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert!(scan.stubs.agent_runs().iter().all(|run| run.has("--json-schema")), "no run manages a phase");

    let runs = scan.checker_runs();
    assert_eq!(runs.len(), 2);
    for run in &runs {
        assert_eq!(run.value_of("--tools"), Some("Read,Glob,Grep"));
        assert_eq!(run.value_of("--permission-mode"), Some("dontAsk"));
        assert!(run.has("--strict-mcp-config") && run.has("--no-chrome"), "{:?}", run.args);
        assert_eq!(run.short_cache, "1");
        assert!(run.prompt.contains("Try to refute it") && run.prompt.contains("Your agent ID is checker-"), "{}", run.prompt);
        assert!(!run.args.iter().any(|arg| arg.contains("Try to refute it")), "the prompt is not an argument: {:?}", run.args);
    }

    assert_eq!(verdicts(&result), [("fp-1".into(), "confirmed".into()), ("fp-2".into(), "rejected".into())]);
    let held = unit(&result, UPLOAD);
    assert_eq!((held["agent_id"].as_str(), held["status"].as_str()), (Some("hunter-1"), Some("candidate")), "{held}");
    assert_eq!(checkers(&held), ["hunter-1", "checker-1"]);
    let cleared = unit(&result, ACCESS);
    assert_eq!((cleared["status"].as_str(), cleared["result_fingerprints"].clone()), (Some("covered"), json!([])), "{cleared}");
    let details = json_file(&result, "run-metadata.json");
    assert_eq!(details["final_verifiers"], json!([{"fingerprint": "fp-1", "agent_id": "checker-1"}]));
    assert_eq!(details["run_status"], "complete");
    let live: Vec<Value> = scan.engine.finding_batches().concat();
    assert_eq!(live.len(), 1, "only the finding that stands is sent early: {live:?}");
    assert_eq!(live[0]["fingerprint"], "fp-1");
    let check_spend = result["usage"].as_array().unwrap().iter().find(|phase| phase["phase"] == "check").unwrap();
    assert_eq!(check_spend["agentRuns"].as_array().unwrap().len(), 4, "one run for leads, one merge run and two checkers: {check_spend}");
    assert!(result["files"]["REPORT.md"].as_str().unwrap().contains("read from the code only. It was not run."));
    assert!(result["files"]["hunt-candidates.json"].is_null(), "unchecked candidates are not sent");
}

#[test]
fn a_bad_answer_gets_one_retry_that_says_what_was_wrong() {
    let mut scan = staged(
        vec![hunted(UPLOAD, &["fp-1"])],
        json!([candidate("fp-1")]),
        &[
            json!({"when": ["was refused", "has no line 99"], "answer": facts_answer(confirmed("fp-1", 1))}),
            json!({"when": [about("fp-1")], "answer": {"facts": facts_answer(confirmed("fp-1", 1))["facts"], "record": confirmed("fp-1", 99)}}),
        ],
    );

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.checker_runs().len(), 2);
    assert_eq!(verdicts(&result), [("fp-1".into(), "confirmed".into())]);
}

#[test]
fn an_answer_without_the_plain_fields_is_refused_and_asked_again() {
    let mut without_plain = confirmed("fp-1", 1);
    without_plain.as_object_mut().unwrap().remove("plain");
    let mut scan = staged(
        vec![hunted(UPLOAD, &["fp-1"])],
        json!([candidate("fp-1")]),
        &[
            json!({"when": ["was refused", "missing required field \"plain\""], "answer": facts_answer(confirmed("fp-1", 1))}),
            checked("fp-1", without_plain),
        ],
    );

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.checker_runs().len(), 2, "the first answer is refused and the checker is asked once more");
    assert_eq!(verdicts(&result), [("fp-1".into(), "confirmed".into())]);
}

fn with_quote(mut answer: Value, quote: &str) -> Value {
    answer["facts"]["reach"]["quote"] = json!(quote);
    answer
}

#[test]
fn a_quote_that_is_not_in_the_file_is_retried_once_then_the_candidate_is_recorded_as_not_covered() {
    let wrong = |fingerprint: &str| json!({"when": [about(fingerprint)], "answer": with_quote(facts_answer(confirmed(fingerprint, 1)), "this text is nowhere")});
    let mut scan = two_candidates(&[wrong("fp-2"), checked("fp-1", confirmed("fp-1", 1))]);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.checker_runs().len(), 3, "one retry, then no more");
    assert_eq!(verdicts(&result), [("fp-1".into(), "confirmed".into())]);
    let left = unit(&result, ACCESS);
    assert!(left["unresolved"][0].as_str().unwrap().starts_with("area_not_checked: candidate fp-2"), "{left}");
}

#[test]
fn the_facts_and_the_row_that_decided_are_saved_with_the_scan() {
    let mut scan = two_candidates(&[checked("fp-1", confirmed("fp-1", 1)), checked("fp-2", rejected("fp-2"))]);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    let saved = json_file(&result, "status-facts.json");
    let rows: Vec<(&str, &str, &str)> = saved
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| (entry["fingerprint"].as_str().unwrap(), entry["status"].as_str().unwrap(), entry["row"].as_str().unwrap()))
        .collect();
    assert_eq!(rows, [("fp-1", "confirmed", "proven"), ("fp-2", "rejected", "no_entry")]);
    assert_eq!(saved[0]["facts"]["entry"]["quote"], "line1 = 1");
}

const CLONED_COMMIT: &str = "0123456789abcdef0123456789abcdef01234567";

fn checked_earlier(commit: &str, model: &str) -> Value {
    let mut first = two_candidates(&[checked("fp-1", confirmed("fp-1", 1)), checked("fp-2", rejected("fp-2"))]);
    let result = first.run("standard");
    assert_eq!(result["state"], "succeeded", "{result}");
    let entries = json_file(&result, "status-facts.json");
    json!({"scans": [{"scanId": "scan_before", "commit": commit, "model": model, "effort": "high", "entries": entries}]})
}

#[test]
fn a_second_scan_of_the_same_commit_keeps_the_statuses_already_checked_and_runs_no_checker() {
    let earlier = checked_earlier(CLONED_COMMIT, "claude-sonnet-5-5");
    let mut again = two_candidates(&[]);
    again.checked_before = Some(earlier);

    let result = again.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(again.checker_runs().len(), 0);
    assert_eq!(verdicts(&result), [("fp-1".into(), "confirmed".into()), ("fp-2".into(), "rejected".into())]);
    let records = json_file(&result, "findings.json");
    assert_eq!(records[0]["status_reused_from"], "scan_before");
}

#[test]
fn a_second_scan_checks_again_when_the_commit_or_the_model_changed() {
    for (commit, model) in [("fedcba9876543210fedcba9876543210fedcba98", "claude-sonnet-5-5"), (CLONED_COMMIT, "claude-opus-5-1")] {
        let earlier = checked_earlier(commit, model);
        let mut again = two_candidates(&[checked("fp-1", confirmed("fp-1", 1)), checked("fp-2", rejected("fp-2"))]);
        again.checked_before = Some(earlier);

        let result = again.run("standard");

        assert_eq!(result["state"], "succeeded", "{result}");
        assert_eq!(again.checker_runs().len(), 2, "{commit} {model}");
    }
}

#[test]
fn a_record_whose_verdict_is_not_the_one_the_facts_give_is_refused() {
    let disagrees =
        json!({"when": [about("fp-1")], "answer": {"facts": facts_answer(rejected("fp-1"))["facts"], "record": confirmed("fp-1", 1)}});
    let mut scan = two_candidates(&[disagrees, checked("fp-2", rejected("fp-2"))]);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert!(verdicts(&result).iter().all(|(print, _)| print != "fp-1"), "{result}");
}

#[test]
fn two_bad_answers_defer_the_area_and_keep_the_other_results_without_a_partial_scan() {
    let bad = [json!({"when": [about("fp-2")], "text": "I could not decide."}), checked("fp-1", confirmed("fp-1", 1))];
    let mut scan = two_candidates(&bad);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.checker_runs().len(), 3, "one retry, then no more");
    assert_eq!(verdicts(&result), [("fp-1".into(), "confirmed".into())]);
    let left = unit(&result, ACCESS);
    assert_eq!(left["status"], "deferred", "{left}");
    assert!(left["unresolved"][0].as_str().unwrap().starts_with("area_not_checked: candidate fp-2"), "{left}");
    let details = json_file(&result, "run-metadata.json");
    assert_eq!((details["run_status"].as_str(), details["incomplete_reason"].as_str()), (Some("incomplete"), Some("area_not_checked")));
    let report = result["files"]["REPORT.md"].as_str().unwrap();
    assert!(report.starts_with("# Security audit report"), "not a Partial Scan: {report}");
    assert!(report.contains("src/api.ts#POST /users") && report.contains("An Agent run gave no usable answer"), "{report}");
}

#[test]
fn no_more_than_six_run_at_once_and_their_limits_never_pass_the_pool() {
    let rules: Vec<Value> = (10..24)
        .map(|n| with(with(checked(&format!("fp-{n}"), rejected(&format!("fp-{n}"))), "sleepMs", json!(300)), "cost", json!(0.4)))
        .collect();
    let mut scan = many_candidates(14, &rules);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(verdicts(&result).len(), 14);
    let (mut running, mut most, mut spent) = (std::collections::BTreeMap::new(), 0, 0.0);
    for event in scan.stubs.agent_events() {
        let pid = event["pid"].as_u64().unwrap();
        if event["event"] == "start" {
            running.insert(pid, event["budget"].as_f64().unwrap());
            most = most.max(running.len());
            let reserved: f64 = running.values().sum();
            assert!(spent + reserved <= 12.0 + 1e-6, "the Pool of $12 is passed: {spent} spent, {reserved} reserved");
        } else {
            running.remove(&pid);
            spent += event["cost"].as_f64().unwrap();
        }
    }
    assert!((2..=6).contains(&most), "{most} ran at once");
}

#[test]
fn the_report_tells_a_confirmed_finding_from_a_lead() {
    let lead = json!({
        "verdict": "needs_validation", "fingerprint": "fp-2", "title": "Proxy may allow large bodies", "description": "The size limit is not in the code.",
        "claimed_root_cause": "No size limit.",
        "plain": {
            "summary": "Large uploads might not be stopped.", "who": "Any signed-in user",
            "what_happens": "A user might send files big enough to slow the site.", "check": "Ask whoever runs the server for its upload size limit."
        },
        "trace": [{"kind": "sink", "label": "File is saved", "file": "src/upload.ts", "line": 1, "scope": "upload", "description": "the write"}],
        "evidence": [{"file": "src/upload.ts", "line": 1, "description": "no limit"}], "blocker": "deployment_config", "blockers": ["The proxy settings are not in the repository."],
        "validation_plan": {"deployment": "Ask the owner for the proxy's body limit."}
    });
    let mut scan = two_candidates(&[checked("fp-1", confirmed("fp-1", 1)), checked("fp-2", lead)]);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    let file = |name: &str| result["files"][name].as_str().unwrap().to_string();
    assert!(file("REPORT.md").contains("1 confirmed finding (1 high) and 1 lead that needs validation"), "{result}");
    assert!(file("FINDINGS-DETAIL.md").contains("Upload accepts any type"), "{result}");
    let leads = file("NEEDS-VALIDATION.md");
    assert!(leads.contains("Proxy may allow large bodies") && !leads.contains("Upload accepts any type"), "{leads}");
    assert!(
        leads.contains("deployment_config") && leads.contains("The proxy settings are not in the repository."),
        "the lead shows its blocker and what is missing: {leads}"
    );
}

fn lead_with_advice() -> Value {
    let lead = json!({
        "verdict": "needs_validation", "fingerprint": "fp-2", "title": "Proxy may allow large bodies", "description": "The size limit is not in the code.",
        "claimed_root_cause": "No size limit.",
        "plain": {
            "summary": "Large uploads might not be stopped.", "who": "Any signed-in user",
            "what_happens": "A user might send files big enough to slow the site.", "check": "Ask whoever runs the server for its upload size limit."
        },
        "trace": [{"kind": "sink", "label": "File is saved", "file": "src/upload.ts", "line": 2, "scope": "upload", "description": "the write"}],
        "evidence": [{"file": "src/upload.ts", "line": 1, "description": "no limit"}], "blocker": "server_code_absent", "blockers": ["The server repo is not here."],
        "validation_plan": {"deployment": "Ask the owner for the proxy's body limit."},
        "needs_login": false, "estimated_severity": "high", "suggested_fix": "Check the size limit in the server repo first, then cap the body."
    });
    let mut answer = facts_answer(lead);
    answer["facts"]["missing"]["repo"] = json!({"name": "line3", "file": "src/upload.ts", "line": 3, "quote": "line3 = 3"});
    answer
}

fn finding_of(result: &Value, fingerprint: &str) -> Value {
    json_file(result, "findings.json").as_array().unwrap().iter().find(|f| f["fingerprint"] == fingerprint).unwrap().clone()
}

#[test]
fn a_lead_keeps_its_exposure_estimate_fix_and_the_missing_repo_with_its_quote() {
    let mut scan = two_candidates(&[checked("fp-1", confirmed("fp-1", 1)), json!({"when": [about("fp-2")], "answer": lead_with_advice()})]);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    let lead = finding_of(&result, "fp-2");
    assert_eq!(lead["needs_login"], false, "{lead}");
    assert_eq!(lead["estimated_severity"], "high", "{lead}");
    assert_eq!(lead["suggested_fix"], "Check the size limit in the server repo first, then cap the body.", "{lead}");
    assert_eq!(lead["missing_repo"], json!({"name": "line3", "file": "src/upload.ts", "line": 3, "quote": "line3 = 3"}), "{lead}");
}

#[test]
fn a_missing_repo_without_its_quote_in_the_source_is_not_named() {
    let mut answer = lead_with_advice();
    answer["facts"]["missing"]["repo"]["quote"] = json!("acme/api is not in this file");
    let mut scan = two_candidates(&[checked("fp-1", confirmed("fp-1", 1)), json!({"when": [about("fp-2")], "answer": answer})]);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    let lead = finding_of(&result, "fp-2");
    assert_eq!((lead["verdict"].as_str(), lead.get("missing_repo")), (Some("needs_validation"), None), "{lead}");
}

#[test]
fn a_confirmed_finding_carries_no_estimate() {
    let record = with(confirmed("fp-1", 1), "estimated_severity", json!("critical"));
    let mut scan = two_candidates(&[checked("fp-1", record), checked("fp-2", rejected("fp-2"))]);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(finding_of(&result, "fp-1").get("estimated_severity"), None);
}

#[test]
fn money_that_runs_out_during_the_check_makes_a_partial_scan() {
    let mut scan = two_candidates(&[with(checked("fp-1", rejected("fp-1")), "cost", json!(0.3))]);

    let result = scan.run_spending("standard", 6.0, 5.7);

    assert_eq!(result["state"], "succeeded", "{result}");
    let report = result["files"]["REPORT.md"].as_str().unwrap();
    assert!(report.starts_with("PARTIAL: money ran out; 1 units were not covered."), "{report}");
    assert_eq!(verdicts(&result), [("fp-1".into(), "rejected".into())]);
    assert_eq!(unit(&result, ACCESS)["unresolved"][0], "money_exhausted");
    assert_eq!(json_file(&result, "run-metadata.json")["incomplete_reason"], "money_exhausted");
}

#[test]
fn a_stuck_checker_is_stopped_and_its_area_deferred() {
    let mut scan = two_candidates(&[with(checked("fp-2", rejected("fp-2")), "wait", json!(true)), checked("fp-1", confirmed("fp-1", 1))]);
    scan.runner.env.push(("ELISE_PHASE_MINUTE_MS", "250".to_string()));

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(scan.checker_runs().len(), 3);
    assert_eq!(unit(&result, ACCESS)["status"], "deferred");
    assert_eq!(verdicts(&result), [("fp-1".into(), "confirmed".into())]);
}

#[test]
fn the_check_phase_keeps_its_own_time_limit() {
    let rules: Vec<Value> = (10..60)
        .map(|n| {
            let millis = if n == 10 { 0 } else { 700 };
            with(checked(&format!("fp-{n}"), confirmed(&format!("fp-{n}"), 1)), "sleepMs", json!(millis))
        })
        .collect();
    let mut scan = many_candidates(50, &rules);
    scan.runner.env.push(("ELISE_PHASE_MINUTE_MS", "100".to_string()));
    scan.runner.env.push(("ELISE_AGENTS_AT_ONCE", "2".to_string()));

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    let report = result["files"]["REPORT.md"].as_str().unwrap();
    assert!(report.starts_with("PARTIAL: a phase ran out of time;"), "{report}");
    assert!(report.contains("Candidates that were not validated") && report.contains("`fp-59`"), "{report}");
    let kept: Vec<String> = verdicts(&result).into_iter().map(|(fingerprint, _)| fingerprint).collect();
    assert!(kept.contains(&"fp-10".to_string()) && kept.len() < 50, "{kept:?}");
    let verifiers = json_file(&result, "run-metadata.json")["final_verifiers"].as_array().unwrap().len();
    assert_eq!(verifiers, kept.len(), "every finding that was kept names who checked it");
}

#[test]
fn a_checker_that_crashes_twice_leaves_its_candidate_unchecked_and_the_scan_misses_its_profile() {
    let mut scan = two_candidates(&[json!({"when": [about("fp-1")], "crash": "the agent said: boom"}), checked("fp-2", rejected("fp-2"))]);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(verdicts(&result), [("fp-2".to_string(), "rejected".to_string())]);
    assert_eq!(json_file(&result, "run-metadata.json")["incomplete_reason"], "area_not_checked");
}

#[cfg(unix)]
#[test]
fn stopping_the_scan_stops_every_run_and_keeps_the_answers_that_arrived() {
    let waiting = with(json!({"when": []}), "wait", json!(true));
    let mut scan = many_candidates(4, &[checked("fp-10", rejected("fp-10")), waiting]);
    scan.queue("standard", 0.0, 0.0);
    let running = scan.runner.start(&["run", "--once"]);
    let pids = scan.stubs.waiting_agents(3);
    let saved = scan.stubs.work_folder("scan_c").join("answers").join("checker-1.json");
    assert!(support::until(|| saved.is_file()), "the first answer is saved as it arrives");

    running.signal("INT");
    running.finish();

    for pid in pids {
        let alive = || {
            std::process::Command::new("kill")
                .args(["-0", &pid.to_string()])
                .stderr(std::process::Stdio::null())
                .status()
                .unwrap()
                .success()
        };
        assert!(support::until(|| !alive()), "stub {pid} still runs");
    }
    let result = scan.engine.results().remove(0).1;
    assert_eq!(result["state"], "failed", "{result}");
}

#[test]
fn a_claude_without_structured_answers_stops_a_new_flow_scan_before_any_run() {
    let mut scan = two_candidates(&[]);
    scan.stubs.claude_lacks("--json-schema");

    let result = scan.run("standard");

    assert_eq!(result["state"], "failed", "{result}");
    assert!(result["error"].as_str().unwrap().contains("--json-schema"), "{result}");
    assert!(scan.stubs.agent_runs().is_empty());
}

#[test]
fn an_area_whose_candidates_all_fail_or_fall_is_deferred_and_names_each_unchecked_one() {
    let bad = |fingerprint: &str| json!({"when": [about(fingerprint)], "text": "no"});
    let mut scan = staged(
        vec![hunted(UPLOAD, &["fp-1", "fp-2", "fp-3"])],
        json!([candidate("fp-1"), candidate("fp-2"), candidate("fp-3")]),
        &[bad("fp-1"), bad("fp-2"), with(checked("fp-3", rejected("fp-3")), "sleepMs", json!(1500))],
    );

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    let left = unit(&result, UPLOAD);
    assert_eq!(left["status"], "deferred", "{left}");
    let why = left["unresolved"].to_string();
    assert!(why.contains("candidate fp-1") && why.contains("candidate fp-2") && !why.contains("candidate fp-3"), "{left}");
}

#[test]
fn a_candidate_that_no_unit_holds_is_still_named_when_it_cannot_be_checked() {
    let mut loose = candidate("fp-9");
    loose["trace"][0]["file"] = json!("elsewhere.ts");
    let mut scan = staged(
        vec![hunted(UPLOAD, &["fp-1"])],
        json!([candidate("fp-1"), loose]),
        &[json!({"when": [about("fp-9")], "text": "no"}), checked("fp-1", confirmed("fp-1", 1))],
    );

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    assert_eq!(json_file(&result, "run-metadata.json")["unchecked_candidates"], json!(["fp-9"]));
    let report = result["files"]["REPORT.md"].as_str().unwrap();
    assert!(report.contains("Candidates that were not validated") && report.contains("fp-9"), "{report}");
}

#[test]
fn a_candidate_that_fails_first_does_not_take_the_unit_from_a_finding_decided_later() {
    let slow = with(checked("fp-1", confirmed("fp-1", 1)), "sleepMs", json!(1500));
    let bad = json!({"when": [about("fp-2")], "text": "no"});
    let mut scan = staged(vec![hunted(UPLOAD, &["fp-1", "fp-2"])], json!([candidate("fp-1"), candidate("fp-2")]), &[bad, slow]);

    let result = scan.run("standard");

    assert_eq!(result["state"], "succeeded", "{result}");
    let held = unit(&result, UPLOAD);
    assert_eq!(held["status"], "candidate", "{held}");
    assert!(checkers(&held).iter().any(|agent| agent.starts_with("checker-")), "{held}");
    assert_eq!(held["result_fingerprints"], json!(["fp-1", "fp-2"]));
}
