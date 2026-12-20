mod support;

use serde_json::{json, Value};
use support::{finding_json, repo_json, scan_json, Engine, Output, Runner};

const WIDGETS: &str = "a1111111-1111-4111-8111-111111111111";
const GADGETS: &str = "a2222222-2222-4222-8222-222222222222";
const SCAN: &str = "000000001-aaaa";

fn seeded(scope: &str) -> (Engine, Runner) {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_scan(scan_json(SCAN, WIDGETS, "acme/widgets", "succeeded"));
    engine.add_finding(finding_json(SCAN, "acme/widgets", Some("high"), "confirmed", "SQL built from input"));
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access(scope)));
    (engine, runner)
}

fn json_of(output: &Output) -> Value {
    serde_json::from_str(&output.stdout).unwrap_or_else(|why| panic!("{why}: {}{}", output.stdout, output.stderr))
}

fn code_of(output: &Output) -> Value {
    json_of(output)["error"]["code"].clone()
}

#[test]
fn a_prefix_returns_the_item_findings_lists() {
    let (_engine, runner) = seeded("read");

    let one = runner.run(&["finding", "abababab", "--json"], "");

    assert_eq!(one.code, 0, "{}", one.stderr);
    let listed = json_of(&runner.run(&["findings", "--json"], ""))["findings"][0].clone();
    let mut item = json_of(&one)["finding"].clone();
    item.as_object_mut().unwrap().retain(|key, _| key != "attackPath" && key != "plain");
    assert_eq!(item, listed);
    assert_eq!(listed["title"], "SQL built from input");
}

#[test]
fn the_finding_carries_its_decision() {
    let (_engine, runner) = seeded("start");
    let decided = runner.run(&["triage", "abababab", "--status", "fixed", "--json"], "");
    assert_eq!(decided.code, 0, "{}", decided.stderr);

    let one = runner.run(&["finding", "abababab", "--json"], "");

    assert_eq!(json_of(&one)["finding"]["triage"]["status"], "fixed");
}

#[test]
fn the_full_fingerprint_works_and_so_does_the_text_form() {
    let (_engine, runner) = seeded("read");

    let full = runner.run(&["finding", &"ab".repeat(32), "--json"], "");
    let text = runner.run(&["finding", "abababab"], "");

    assert_eq!(full.code, 0, "{}", full.stderr);
    assert_eq!(text.code, 0, "{}", text.stderr);
    assert!(text.stdout.contains("SQL built from input") && text.stdout.contains("The query joins request text"), "{}", text.stdout);
}

#[test]
fn a_prefix_shorter_than_eight_characters_exits_2() {
    let (_engine, runner) = seeded("read");

    let output = runner.run(&["finding", "abababa", "--json"], "");

    assert_eq!((output.code, code_of(&output)), (2, json!("usage")));
}

#[test]
fn a_prefix_in_two_repos_lists_them_and_repo_resolves_it() {
    let (engine, runner) = seeded("read");
    engine.add_repo(repo_json(GADGETS, "github", None, "acme/gadgets"));
    engine.add_finding(finding_json(SCAN, "acme/gadgets", Some("low"), "confirmed", "Same problem"));

    let both = runner.run(&["finding", "abababab", "--json"], "");
    let one = runner.run(&["finding", "abababab", "--repo", "acme/gadgets", "--json"], "");

    assert_eq!((both.code, code_of(&both)), (2, json!("ambiguous_finding")));
    let repos: Vec<Value> = json_of(&both)["matches"].as_array().unwrap().iter().map(|found| found["repo"].clone()).collect();
    assert_eq!(repos, vec![json!("acme/widgets"), json!("acme/gadgets")]);
    assert_eq!(one.code, 0, "{}", one.stderr);
    assert_eq!(json_of(&one)["finding"]["title"], "Same problem");
}

#[test]
fn an_unknown_fingerprint_exits_1_with_not_found() {
    let (_engine, runner) = seeded("read");

    let output = runner.run(&["finding", "cdcdcdcd", "--json"], "");

    assert_eq!((output.code, code_of(&output)), (1, json!("not_found")));
}

fn path_steps() -> Value {
    json!([
        { "kind": "entrypoint", "label": "Request body reaches /api/upload", "file": "src/routes/upload.ts", "line": 14 },
        { "kind": "propagation", "label": "Check the file name", "file": "src/lib/files.ts", "line": 31, "fix": true },
        { "kind": "sink", "label": "Name passed to fs.writeFile", "file": "src/lib/files.ts", "line": 40 }
    ])
}

fn plain_text() -> Value {
    json!({ "harm": "An attacker writes any file on the server", "fix": "Check the file name" })
}

fn with_path() -> (Engine, Runner) {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_scan(scan_json(SCAN, WIDGETS, "acme/widgets", "succeeded"));
    let mut finding = finding_json(SCAN, "acme/widgets", Some("high"), "confirmed", "SQL built from input");
    finding["attackPath"] = path_steps();
    finding["plain"] = plain_text();
    engine.add_finding(finding);
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access("read")));
    (engine, runner)
}

#[test]
fn the_finding_json_carries_the_attack_path_and_plain_text_as_the_engine_sent_them() {
    let (_engine, runner) = with_path();

    let one = json_of(&runner.run(&["finding", "abababab", "--json"], ""));

    assert_eq!(one["finding"]["attackPath"], path_steps());
    assert_eq!(one["finding"]["plain"], plain_text());
}

#[test]
fn the_finding_json_has_null_path_and_plain_when_the_engine_sent_none() {
    let (_engine, runner) = seeded("read");

    let one = json_of(&runner.run(&["finding", "abababab", "--json"], ""));

    assert_eq!(one["finding"].get("attackPath"), Some(&Value::Null));
    assert_eq!(one["finding"].get("plain"), Some(&Value::Null));
}

#[test]
fn the_findings_list_json_keeps_its_keys_for_a_finding_with_a_path() {
    let (_engine, runner) = with_path();

    let listed = json_of(&runner.run(&["findings", "--json"], ""))["findings"][0].clone();

    assert_eq!(listed.get("attackPath"), None);
    assert_eq!(listed.get("plain"), None);
}
