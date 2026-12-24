use crate::support;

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
fn a_finding_whose_status_was_kept_from_an_earlier_scan_names_that_scan() {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_scan(scan_json(SCAN, WIDGETS, "acme/widgets", "succeeded"));
    let mut kept = finding_json(SCAN, "acme/widgets", Some("high"), "confirmed", "SQL built from input");
    kept["statusReusedFrom"] = json!("000000000-earlier");
    engine.add_finding(kept);
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access("read")));

    let text = runner.run(&["finding", "abababab"], "");
    let json = runner.run(&["finding", "abababab", "--json"], "");

    assert!(text.stdout.contains("Status: kept from Scan 000000000-earlier"), "{}", text.stdout);
    assert_eq!(json_of(&json)["finding"]["statusReusedFrom"], "000000000-earlier");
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
fn a_finding_that_opened_again_shows_the_earlier_decision_in_both_forms() {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_scan(scan_json(SCAN, WIDGETS, "acme/widgets", "succeeded"));
    let mut again = finding_json(SCAN, "acme/widgets", Some("high"), "confirmed", "SQL built from input");
    again["earlierDecision"] =
        json!({ "status": "false_positive", "decidedBy": "Ada Rossi", "decidedAt": "2026-11-05T10:00:00.000Z", "acceptedUntil": null });
    engine.add_finding(again);
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access("read")));

    let shown = json_of(&runner.run(&["finding", "abababab", "--json"], ""));
    let text = runner.run(&["finding", "abababab"], "");

    assert_eq!(shown["finding"]["earlierDecision"]["decidedBy"], "Ada Rossi", "{shown}");
    assert!(
        text.stdout.contains("Earlier decision: false positive by Ada Rossi on 2026-11-05. The code changed, so it is open again."),
        "{}",
        text.stdout
    );
}

#[test]
fn an_accepted_risk_keeps_its_end_date_beside_the_finding_that_opened_again() {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_scan(scan_json(SCAN, WIDGETS, "acme/widgets", "succeeded"));
    let mut again = finding_json(SCAN, "acme/widgets", Some("high"), "confirmed", "SQL built from input");
    again["earlierDecision"] = json!({
        "status": "accepted_risk", "decidedBy": "Ada Rossi",
        "decidedAt": "2026-11-05T10:00:00.000Z", "acceptedUntil": "2027-01-04T10:00:00.000Z"
    });
    engine.add_finding(again);
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access("read")));

    let shown = json_of(&runner.run(&["finding", "abababab", "--json"], ""));
    let text = runner.run(&["finding", "abababab"], "");

    assert_eq!(shown["finding"]["earlierDecision"]["acceptedUntil"], "2027-01-04T10:00:00.000Z", "{shown}");
    assert!(text.stdout.contains("by Ada Rossi on 2026-11-05, until 2027-01-04."), "{}", text.stdout);
}

#[test]
fn a_finding_shows_its_exposure_estimate_and_missing_repo_in_both_forms_and_nothing_without_them() {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_scan(scan_json(SCAN, WIDGETS, "acme/widgets", "succeeded"));
    let mut lead = finding_json(SCAN, "acme/widgets", None, "needs_validation", "SQL built from input");
    lead["needsLogin"] = json!(false);
    lead["estimatedSeverity"] = json!("high");
    lead["missingRepo"] = json!({ "name": "acme/api", "file": "src/a.ts", "line": 3, "quote": "import api from \"acme/api\"" });
    engine.add_finding(lead);
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access("read")));

    let shown = json_of(&runner.run(&["finding", "abababab", "--json"], ""));
    let text = runner.run(&["finding", "abababab"], "");

    assert_eq!(shown["finding"]["needsLogin"], false, "{shown}");
    assert_eq!(shown["finding"]["estimatedSeverity"], "high", "{shown}");
    assert_eq!(shown["finding"]["missingRepo"]["name"], "acme/api", "{shown}");
    for line in ["Exposure: no login needed", "Likely severity: high (an estimate", "Missing repo: acme/api (src/a.ts:3: import api"] {
        assert!(text.stdout.contains(line), "{line}: {}", text.stdout);
    }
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
        { "kind": "propagation", "label": "File name read from the request", "file": "src/lib/files.ts", "line": 31, "fix": true },
        { "kind": "sink", "label": "Name passed to fs.writeFile", "file": "src/lib/files.ts", "line": 40 }
    ])
}

fn plain_text() -> Value {
    json!({ "what_happens": "An attacker writes any file on the server", "fix": "Check the file name" })
}

fn with_path() -> (Engine, Runner) {
    rail_runner("confirmed", path_steps(), plain_text())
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

    let mut keys: Vec<&str> = listed.as_object().unwrap().keys().map(String::as_str).collect();
    keys.sort_unstable();
    let mut before = [
        "scanId",
        "repo",
        "fingerprint",
        "status",
        "severity",
        "title",
        "class",
        "file",
        "line",
        "actor",
        "impact",
        "evidence",
        "fix",
        "needs",
        "triage",
        "crossCheck",
        "open",
        "latestScan",
    ];
    before.sort_unstable();
    assert_eq!(keys, before);
}

fn rail_runner(status: &str, path: Value, plain: Value) -> (Engine, Runner) {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_scan(scan_json(SCAN, WIDGETS, "acme/widgets", "succeeded"));
    let mut finding = finding_json(SCAN, "acme/widgets", Some("high"), status, "SQL built from input");
    finding["attackPath"] = path;
    finding["plain"] = plain;
    engine.add_finding(finding);
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access("read")));
    (engine, runner)
}

fn without_color(text: &str) -> String {
    let mut plain = String::new();
    let mut chars = text.chars();
    while let Some(next) = chars.next() {
        if next == '\u{1b}' {
            for skipped in chars.by_ref() {
                if skipped == 'm' {
                    break;
                }
            }
        } else {
            plain.push(next);
        }
    }
    plain
}

fn printed(runner: &Runner) -> String {
    let output = runner.run(&["finding", "abababab"], "");
    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    output.stdout
}

const FIX_RAIL: &str = "
How it happens

  ●  Request body reaches /api/upload
  │  where it starts · src/routes/upload.ts:14
  │
  ◆  File name read from the request   changed
  │  Check the file name · src/lib/files.ts:31
  ┊
  ○  Name passed to fs.writeFile       Stopped
  ┊  where the harm happens · src/lib/files.ts:40
  ┊
  ✖  What goes wrong
     An attacker writes any file on the server

  ● step  ◆ fix  ○ stopped by the fix
";

#[test]
fn a_confirmed_finding_prints_the_rail_with_the_fix_card_and_the_dotted_rail_after_it() {
    let (_engine, mut runner) = rail_runner("confirmed", path_steps(), plain_text());
    runner.env.push(("ELISE_TEST_TERMINAL", "1".to_string()));

    let text = without_color(&printed(&runner));

    assert!(text.contains(FIX_RAIL), "{text}");
    assert!(text.find("How it happens").unwrap() < text.find("\nWho:").unwrap(), "{text}");
    assert!(text.find("Latest Scan").is_none_or(|at| at < text.find("How it happens").unwrap()), "{text}");
}

#[test]
fn on_a_terminal_the_fix_is_green_and_the_harm_is_red() {
    let (_engine, mut runner) = rail_runner("confirmed", path_steps(), plain_text());
    runner.env.push(("ELISE_TEST_TERMINAL", "1".to_string()));

    let text = printed(&runner);

    assert!(text.contains("\u{1b}[32m◆  File name read from the request"), "{text}");
    assert!(text.contains("\u{1b}[31m✖  What goes wrong"), "{text}");
}

#[test]
fn a_finding_that_needs_validation_ends_in_not_proven_yet_with_no_fix_card() {
    let (_engine, mut runner) = rail_runner("needs_validation", path_steps(), plain_text());
    runner.env.push(("ELISE_TEST_TERMINAL", "1".to_string()));

    let text = without_color(&printed(&runner));

    assert!(text.contains("  ?  Not proven yet\n\n  ● step\n"), "{text}");
    assert!(!text.contains('◆') && !text.contains("Stopped") && !text.contains('┊'), "{text}");
}

#[test]
fn a_finding_without_plain_harm_text_ends_in_the_harm_happens_here() {
    let (_engine, mut runner) = rail_runner("confirmed", path_steps(), json!(null));
    runner.env.push(("ELISE_TEST_TERMINAL", "1".to_string()));

    let text = without_color(&printed(&runner));

    assert!(text.contains("  ✖  What goes wrong\n     The harm happens here\n"), "{text}");
    assert!(text.contains("│  where the fix goes · src/lib/files.ts:31"), "{text}");
}

#[test]
fn a_long_plain_fix_text_is_cut_at_a_word_before_sixty_characters() {
    let long = "Require an admin sign-in for this list and never send sign-in keys back";
    let (_engine, mut runner) = rail_runner("confirmed", path_steps(), json!({ "what_happens": "Harm", "fix": long }));
    runner.env.push(("ELISE_TEST_TERMINAL", "1".to_string()));

    let text = without_color(&printed(&runner));

    assert!(text.contains("│  Require an admin sign-in for this list and never send… · src/lib/files.ts:31"), "{text}");
}

#[test]
fn a_fix_on_the_first_step_keeps_where_the_attack_starts() {
    let path = json!([
        { "kind": "entrypoint", "label": "Visitor asks for user list", "file": "server/src/index.js", "line": 39, "fix": true },
        { "kind": "sink", "label": "All sign-in keys are sent", "file": "server/src/index.js", "line": 40 }
    ]);
    let (_engine, mut runner) = rail_runner("confirmed", path, plain_text());
    runner.env.push(("ELISE_TEST_TERMINAL", "1".to_string()));

    let text = without_color(&printed(&runner));

    assert!(
        text.contains("How it happens\n\n  ◆  Visitor asks for user list   changed\n  │  Check the file name · server/src/index.js:39\n  ┊\n  ○  All sign-in keys are sent    Stopped\n"),
        "{text}"
    );
}

#[test]
fn an_attack_path_the_cli_cannot_read_neither_hides_the_finding_nor_draws_a_rail() {
    let broken = json!([{ "kind": "entrypoint", "label": "Request body reaches /api/upload", "file": "src/routes/upload.ts" }]);
    let (_engine, mut runner) = rail_runner("confirmed", broken.clone(), plain_text());
    runner.env.push(("ELISE_TEST_TERMINAL", "1".to_string()));

    let listed = json_of(&runner.run(&["findings", "--json"], ""));
    let text = printed(&runner);
    let one = json_of(&runner.run(&["finding", "abababab", "--json"], ""));

    assert_eq!(listed["findings"].as_array().map(Vec::len), Some(1), "{listed}");
    assert!(text.contains("How it happens\n\n  No Attack path for this Finding\n"), "{text}");
    assert_eq!(one["finding"]["attackPath"], broken);
}

#[test]
fn a_finding_without_an_attack_path_says_so_and_the_rest_follows() {
    let (_engine, mut runner) = rail_runner("confirmed", json!(null), json!(null));
    runner.env.push(("ELISE_TEST_TERMINAL", "1".to_string()));

    let text = printed(&runner);

    assert!(text.contains("How it happens\n\n  No Attack path for this Finding\n"), "{text}");
    assert!(text.contains("\nWho:\nan anonymous visitor"), "{text}");
}

#[test]
fn when_stdout_is_not_a_terminal_the_rail_is_ascii_with_no_color_codes() {
    let (_engine, runner) = rail_runner("confirmed", path_steps(), plain_text());

    let text = printed(&runner);

    let ascii = FIX_RAIL
        .replace('●', "*")
        .replace('◆', "+")
        .replace('○', "o")
        .replace('✖', "x")
        .replace('│', "|")
        .replace('┊', ":")
        .replace('·', "-");
    assert!(text.contains(&ascii), "{text}");
    assert!(!text.contains('\u{1b}'), "{text}");
}

#[test]
fn no_color_turns_the_terminal_rail_into_ascii_with_no_color_codes() {
    let (_engine, mut runner) = rail_runner("confirmed", path_steps(), plain_text());
    runner.env.push(("ELISE_TEST_TERMINAL", "1".to_string()));
    runner.env.push(("NO_COLOR", "1".to_string()));

    let text = printed(&runner);

    assert!(
        text.contains("  +  File name read from the request   changed\n  |  Check the file name - src/lib/files.ts:31\n  :\n"),
        "{text}"
    );
    assert!(!text.contains('\u{1b}'), "{text}");
}
