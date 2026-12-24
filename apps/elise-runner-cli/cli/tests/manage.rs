use crate::support;

use serde_json::{json, Value};
use support::manage::{BRANCH_LIMIT, BRANCH_LIMIT_MESSAGE};
use support::{branch_json, repo_json, upload_app_json, Engine, Output, Runner};

const WIDGETS: &str = "a1111111-1111-4111-8111-111111111111";
const GADGETS: &str = "a2222222-2222-4222-8222-222222222222";
const CORE: &str = "b1111111-1111-4111-8111-111111111111";
const LEDGER: &str = "a3333333-3333-4333-8333-333333333333";

fn seeded(scope: &str) -> (Engine, Runner) {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_repo(repo_json(GADGETS, "github", None, "acme/gadgets"));
    engine.add_project(json!({ "id": CORE, "name": "Core platform", "createdAt": "2026-01-01T00:00:00.000Z" }));
    engine.set_branches(WIDGETS, vec![branch_json("main", true, None, None)]);
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access(scope)));
    (engine, runner)
}

fn json_of(output: &Output) -> Value {
    serde_json::from_str(&output.stdout).unwrap_or_else(|why| panic!("{why}: {}{}", output.stdout, output.stderr))
}

fn ok(runner: &Runner, args: &[&str]) -> Value {
    let output = runner.run(args, "");
    assert_eq!(output.code, 0, "{args:?}: {}{}", output.stdout, output.stderr);
    json_of(&output)
}

fn failure(runner: &Runner, args: &[&str], code: i32, error: &str) -> Value {
    let output = runner.run(args, "");
    assert_eq!(output.code, code, "{args:?}: {}{}", output.stdout, output.stderr);
    let shown = json_of(&output);
    assert_eq!(shown["error"]["code"], error, "{args:?}: {shown}");
    shown
}

fn listed(runner: &Runner) -> Vec<String> {
    let shown = ok(runner, &["repos", "--json"]);
    shown["repos"].as_array().unwrap().iter().map(|repo| repo["name"].as_str().unwrap().to_string()).collect()
}

#[test]
fn repos_add_adds_a_new_repo_and_leaves_a_known_one_alone() {
    let (engine, runner) = seeded("start");

    let first = ok(&runner, &["repos", "add", "https://github.com/acme/newcomer", "--json"]);
    let again = ok(&runner, &["repos", "add", "acme/newcomer", "--json"]);
    let known = ok(&runner, &["repos", "add", "acme/widgets", "--json"]);

    assert_eq!((first["added"].clone(), first["repo"]["name"].clone()), (json!(true), json!("acme/newcomer")));
    assert_eq!(first["repo"]["provider"], "github");
    assert_eq!((again["added"].clone(), known["added"].clone()), (json!(false), json!(false)));
    assert_eq!(engine.repo_posts(), vec![json!({ "provider": "github", "repo": "https://github.com/acme/newcomer" })]);
    assert!(listed(&runner).contains(&"acme/newcomer".to_string()));
}

#[test]
fn branches_add_tracks_the_branch_and_the_branch_limit_is_the_engines() {
    let (_engine, runner) = seeded("start");

    let added = ok(&runner, &["branches", "add", "acme/widgets", "release", "--json"]);
    let shown = ok(&runner, &["repos", "--json"]);

    assert_eq!(added["branches"], json!(["main", "release"]));
    assert_eq!(shown["repos"][0]["branches"], json!(["main", "release"]));
    for number in 0..BRANCH_LIMIT {
        runner.run(&["branches", "add", "acme/widgets", &format!("b{number}")], "");
    }
    let refused = failure(&runner, &["branches", "add", "acme/widgets", "one-too-many", "--json"], 1, "refused");
    assert_eq!(refused["error"]["message"], BRANCH_LIMIT_MESSAGE);
}

#[test]
fn a_branch_or_project_name_the_engine_would_refuse_is_shown_with_its_message() {
    let (_engine, runner) = seeded("admin");

    let branch = failure(&runner, &["branches", "add", "acme/widgets", "has space", "--json"], 1, "refused");
    let project = failure(&runner, &["projects", "create", &"x".repeat(61), "--json"], 1, "refused");

    assert!(branch["error"]["message"].as_str().unwrap_or_default().starts_with("name: "), "{branch}");
    assert!(project["error"]["message"].as_str().unwrap_or_default().starts_with("name: "), "{project}");
}

#[test]
fn removing_a_repo_hides_it_and_restoring_brings_it_back() {
    let (engine, runner) = seeded("admin");

    let without_yes = failure(&runner, &["repos", "remove", "acme/widgets", "--no-input", "--json"], 2, "needs_yes");
    let removed = ok(&runner, &["repos", "remove", "acme/widgets", "--yes", "--json"]);
    let hidden = listed(&runner);
    let restored = ok(&runner, &["repos", "restore", "acme/widgets", "--json"]);

    assert_eq!(without_yes["ok"], false);
    assert_eq!((removed["removed"].clone(), removed["repo"]["id"].clone()), (json!(true), json!(WIDGETS)));
    assert_eq!(hidden, vec!["acme/gadgets".to_string()]);
    assert_eq!((restored["restored"].clone(), restored["repo"]["name"].clone()), (json!(true), json!("acme/widgets")));
    assert!(listed(&runner).contains(&"acme/widgets".to_string()));
    let requests = engine.access_requests();
    assert!(requests.contains(&format!("DELETE /repos/{WIDGETS}")), "{requests:?}");
    assert_eq!(requests.iter().filter(|request| request.starts_with("DELETE")).count(), 1);
}

#[test]
fn a_removed_upload_app_is_restored_by_its_name_however_it_is_cased() {
    for (name, typed) in [("billing", "billing"), ("My App", "my APP"), ("app.v2", "App.v2")] {
        let (engine, runner) = seeded("admin");
        engine.add_repo(upload_app_json(LEDGER, name));
        ok(&runner, &["repos", "remove", LEDGER, "--yes", "--json"]);

        let restored = ok(&runner, &["repos", "restore", typed, "--json"]);

        assert_eq!(restored["repo"]["id"], LEDGER, "{typed}: {restored}");
        assert!(listed(&runner).contains(&name.to_string()), "{typed}");
    }
}

#[test]
fn an_upload_app_is_listed_as_typed_and_named_by_that_name_however_it_is_cased() {
    let (engine, runner) = seeded("admin");
    engine.add_repo(upload_app_json(LEDGER, "My App"));

    let listed_names = listed(&runner);
    let shown = ok(&runner, &["repo", "my APP", "--json"]);
    let moved = ok(&runner, &["repos", "move", "My App", "Core platform", "--json"]);
    let removed = ok(&runner, &["repos", "remove", "my app", "--yes", "--json"]);

    assert!(listed_names.contains(&"My App".to_string()), "{listed_names:?}");
    assert_eq!(shown["repo"]["id"], LEDGER, "{shown}");
    assert_eq!((moved["repo"]["id"].as_str(), removed["repo"]["id"].as_str()), (Some(LEDGER), Some(LEDGER)));
}

#[test]
fn removing_a_repo_says_a_restore_command_that_can_be_pasted() {
    let (engine, runner) = seeded("admin");
    engine.add_repo(upload_app_json(LEDGER, "My App"));

    let spaced = runner.run(&["repos", "remove", LEDGER, "--yes"], "");
    let plain = runner.run(&["repos", "remove", "acme/widgets", "--yes"], "");

    assert!(spaced.stdout.contains("`elise repos restore \"My App\"` brings it back"), "{}", spaced.stdout);
    assert!(plain.stdout.contains("`elise repos restore acme/widgets` brings it back"), "{}", plain.stdout);
}

#[test]
fn restoring_a_repo_that_is_not_removed_says_so() {
    let (_engine, runner) = seeded("admin");

    let shown = failure(&runner, &["repos", "restore", "acme/widgets", "--json"], 1, "repo_not_found");

    assert!(shown["error"]["message"].as_str().unwrap().contains("No removed repo"), "{shown}");
}

#[test]
fn projects_are_listed_created_renamed_and_deleted_and_their_repos_stay() {
    let (_engine, runner) = seeded("admin");
    ok(&runner, &["repos", "move", "acme/widgets", "Core platform", "--json"]);

    let created = ok(&runner, &["projects", "create", "Mobile", "--json"]);
    let renamed = ok(&runner, &["projects", "rename", "mobile", "Mobile apps", "--json"]);
    let before = ok(&runner, &["projects", "list", "--json"]);
    let deleted = ok(&runner, &["projects", "delete", "core PLATFORM", "--yes", "--json"]);
    let after = ok(&runner, &["projects", "list", "--json"]);

    assert_eq!((created["project"]["name"].clone(), created["created"].clone()), (json!("Mobile"), json!(true)));
    assert_eq!((renamed["project"]["name"].clone(), renamed["previousName"].clone()), (json!("Mobile apps"), json!("Mobile")));
    let names = |shown: &Value| shown["projects"].as_array().unwrap().iter().map(|p| p["name"].clone()).collect::<Vec<_>>();
    assert_eq!(names(&before), vec![json!("Core platform"), json!("Mobile apps")]);
    assert_eq!(before["projects"][0]["repos"], 1);
    assert_eq!((deleted["deleted"].clone(), names(&after)), (json!(true), vec![json!("Mobile apps")]));
    assert_eq!(ok(&runner, &["repo", "acme/widgets", "--json"])["repo"]["project"], Value::Null);
}

#[test]
fn projects_delete_without_yes_and_without_a_terminal_deletes_nothing() {
    let (_engine, runner) = seeded("admin");

    failure(&runner, &["projects", "delete", "Core platform", "--no-input", "--json"], 2, "needs_yes");

    assert_eq!(ok(&runner, &["projects", "list", "--json"])["projects"].as_array().unwrap().len(), 1);
}

#[test]
fn repos_move_puts_a_repo_in_a_project_and_none_takes_it_out() {
    let (_engine, runner) = seeded("admin");

    let moved = ok(&runner, &["repos", "move", "acme/widgets", CORE, "--json"]);
    let inside = ok(&runner, &["repo", "acme/widgets", "--json"])["repo"]["project"].clone();
    let out = ok(&runner, &["repos", "move", "acme/widgets", "--none", "--json"]);
    let outside = ok(&runner, &["repo", "acme/widgets", "--json"])["repo"]["project"].clone();

    assert_eq!(moved["project"], json!({ "id": CORE, "name": "Core platform" }));
    assert_eq!((inside, out["project"].clone(), outside), (json!("Core platform"), Value::Null, Value::Null));
}

#[test]
fn projects_role_sets_and_clears_the_role_of_a_repo_in_a_project() {
    let (_engine, runner) = seeded("admin");
    ok(&runner, &["repos", "move", "acme/widgets", CORE, "--json"]);

    let set = ok(&runner, &["projects", "role", "acme/widgets", "frontend", "--json"]);
    let shown = ok(&runner, &["repos", "--json"]);
    let cleared = ok(&runner, &["projects", "role", "acme/widgets", "--none", "--json"]);

    assert_eq!((set["repo"]["name"].clone(), set["role"].clone()), (json!("acme/widgets"), json!("frontend")));
    assert_eq!(shown["repos"][0]["role"], "frontend");
    assert_eq!(cleared["role"], Value::Null);
}

#[test]
fn a_role_the_engine_refuses_is_shown_with_its_message() {
    let (_engine, runner) = seeded("admin");

    let shown = failure(&runner, &["projects", "role", "acme/widgets", "frontend", "--json"], 1, "refused");

    assert_eq!(shown["error"]["message"], "A Repo needs a Project before it has a role");
}

#[test]
fn projects_crosscheck_starts_a_cross_check_on_the_chosen_runner() {
    let (engine, runner) = seeded("admin");
    engine.add_runner("e1111111-1111-4111-8111-111111111111", "Laptop", "connected");
    ok(&runner, &["repos", "move", "acme/widgets", CORE, "--json"]);
    ok(&runner, &["repos", "move", "acme/gadgets", CORE, "--json"]);

    let started = ok(&runner, &["projects", "crosscheck", "Core platform", "--json"]);

    assert_eq!(started["jobId"], "cc_test");
    assert_eq!(started["project"], json!({ "id": CORE, "name": "Core platform" }));
    assert_eq!(engine.cross_check_posts(), vec![(CORE.to_string(), json!({ "runner_id": "e1111111-1111-4111-8111-111111111111" }))]);
}

#[test]
fn a_cross_check_the_engine_refuses_is_shown_with_its_message() {
    let (engine, runner) = seeded("start");
    engine.add_runner("e1111111-1111-4111-8111-111111111111", "Laptop", "connected");

    let shown = failure(&runner, &["projects", "crosscheck", "Core platform", "--json"], 1, "refused");

    assert_eq!(shown["error"]["message"], "A Cross-check needs a Project with at least two Repos");
    assert!(engine.cross_check_posts().is_empty());
}

#[test]
fn an_unknown_project_is_named_in_the_error() {
    let (_engine, runner) = seeded("admin");

    let shown = failure(&runner, &["repos", "move", "acme/widgets", "Nowhere", "--json"], 1, "project_not_found");

    assert!(shown["error"]["message"].as_str().unwrap().contains("Nowhere"), "{shown}");
}

#[test]
fn a_name_the_engine_refuses_is_shown_as_the_engine_said_it() {
    let (_engine, runner) = seeded("admin");

    let shown = failure(&runner, &["projects", "create", "Core platform", "--json"], 1, "refused");

    assert_eq!(shown["error"]["message"], "A Project with this name already exists");
}

#[test]
fn a_command_without_enough_scope_exits_2_names_the_scope_and_sends_nothing() {
    let cases: [(&str, &[&str]); 7] = [
        ("start", &["repos", "remove", "acme/widgets", "--yes"]),
        ("start", &["repos", "restore", "acme/widgets"]),
        ("start", &["repos", "move", "acme/widgets", "Core platform"]),
        ("start", &["projects", "create", "Mobile"]),
        ("start", &["projects", "rename", "Core platform", "Platform"]),
        ("start", &["projects", "delete", "Core platform", "--yes"]),
        ("read", &["repos", "add", "acme/newcomer"]),
    ];

    for (scope, args) in cases {
        let (engine, mut runner) = seeded(scope);
        let token = engine.grant_cli_access(scope);
        runner.env.push(("ELISE_TOKEN", format!("{scope}:{token}")));
        let mut with_json = args.to_vec();
        with_json.push("--json");

        let shown = failure(&runner, &with_json, 2, "needs_scope");

        let needed = if scope == "start" { "scope admin" } else { "scope start" };
        assert!(shown["error"]["message"].as_str().unwrap().contains(needed), "{args:?}: {shown}");
        assert!(engine.access_requests().is_empty(), "{args:?}: {:?}", engine.access_requests());
    }
}

#[test]
fn an_access_of_unknown_scope_is_refused_by_elise_and_the_scope_is_still_named() {
    let (_engine, runner) = seeded("start");

    let shown = failure(&runner, &["projects", "create", "Mobile", "--json"], 2, "needs_scope");

    assert!(shown["error"]["message"].as_str().unwrap().contains("scope admin"), "{shown}");
}

#[test]
fn branches_add_and_projects_list_need_start_and_read() {
    let (_engine, read) = seeded("read");

    let projects = ok(&read, &["projects", "list", "--json"]);
    failure(&read, &["branches", "add", "acme/widgets", "release", "--json"], 2, "needs_scope");

    assert_eq!(projects["projects"][0]["name"], "Core platform");
}

#[test]
fn a_bare_subcommand_group_names_its_subcommands() {
    let (_engine, runner) = seeded("admin");

    let shown = failure(&runner, &["projects", "--json"], 2, "usage");

    for wanted in ["projects list", "projects create", "projects rename", "projects delete"] {
        assert!(shown["error"]["message"].as_str().unwrap().contains(wanted), "{wanted}: {shown}");
    }
}
