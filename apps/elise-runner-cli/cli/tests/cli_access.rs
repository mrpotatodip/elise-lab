use crate::support;

use serde_json::Value;
use support::{Engine, Runner, USER_CODE};

fn login_with(runner: &Runner, engine: &Engine, run_scans: bool, cli_scope: Option<&str>) {
    let login = runner.start(&["login", "--no-browser"]);
    login.wait_for_output(USER_CODE);
    engine.approve_login_with(run_scans, cli_scope);
    let done = login.finish();
    assert_eq!(done.code, 0, "{}{}", done.stdout, done.stderr);
}

fn status_json(runner: &Runner) -> (i32, Value) {
    let output = runner.run(&["status", "--json"], "");
    let value: Value = serde_json::from_str(&output.stdout).unwrap_or_else(|why| panic!("{why}: {}", output.stdout));
    (output.code, value)
}

fn names_in_home(runner: &Runner) -> Vec<String> {
    let mut names: Vec<String> = runner.home_files().iter().map(|path| path.file_name().unwrap().to_string_lossy().into_owned()).collect();
    names.sort();
    names
}

#[test]
fn both_choices_store_both_credentials_and_status_shows_the_scope() {
    let engine = Engine::start();
    let runner = Runner::new(&engine);

    login_with(&runner, &engine, true, Some("start"));

    assert_eq!(names_in_home(&runner), ["cli-access", "token"]);
    let (code, status) = status_json(&runner);
    assert_eq!(code, 0, "{status}");
    assert_eq!(status["runnerTokenHeld"], true);
    assert_eq!(
        status["cliAccess"],
        serde_json::json!({ "held": true, "state": "valid", "scope": "start", "place": "file", "mayRecordDecisions": null })
    );
    assert_eq!(engine.access_calls(), [engine.access_tokens()[0].clone()]);
}

#[test]
fn a_cli_access_only_login_stores_no_runner_token_and_run_says_so() {
    let engine = Engine::start();
    let runner = Runner::new(&engine);

    login_with(&runner, &engine, false, Some("read"));

    assert_eq!(names_in_home(&runner), ["cli-access"]);
    assert!(engine.tokens().is_empty());
    let (code, status) = status_json(&runner);
    assert_eq!(code, 0, "{status}");
    assert_eq!((status["runnerTokenHeld"].as_bool(), status["cliAccess"]["scope"].as_str()), (Some(false), Some("read")));
    let run = runner.run(&["run", "--once", "--json"], "");
    assert_eq!(run.code, 3, "{}{}", run.stdout, run.stderr);
    assert!(run.stderr.contains("CLI access but no Runner token"), "{}", run.stderr);
}

#[test]
fn status_says_whether_this_computer_may_record_decisions() {
    let engine = Engine::start();
    let runner = Runner::new(&engine);
    login_with(&runner, &engine, false, Some("start"));

    for (may, line) in [(true, "It may record decisions."), (false, "It may not record decisions.")] {
        engine.say_may_record_decisions(may);

        let (_, status) = status_json(&runner);
        let said = runner.run(&["status"], "");

        assert_eq!(status["cliAccess"]["mayRecordDecisions"], may, "{status}");
        assert!(said.stdout.contains(line), "{}", said.stdout);
    }
}

#[test]
fn status_says_nothing_about_decisions_when_elise_does_not_say() {
    let engine = Engine::start();
    let runner = Runner::new(&engine);
    login_with(&runner, &engine, false, Some("start"));

    let (_, status) = status_json(&runner);
    let said = runner.run(&["status"], "");

    assert_eq!(status["cliAccess"]["mayRecordDecisions"], Value::Null, "{status}");
    assert!(!said.stdout.contains("decisions"), "{}", said.stdout);
}

#[test]
fn a_runner_only_login_stores_no_cli_access() {
    let engine = Engine::start();
    let runner = Runner::new(&engine);

    login_with(&runner, &engine, true, None);

    assert_eq!(names_in_home(&runner), ["token"]);
    let (code, status) = status_json(&runner);
    assert_eq!(code, 0, "{status}");
    assert_eq!(status["cliAccess"]["held"], false);
    assert!(engine.access_calls().is_empty());
}

#[test]
fn a_new_login_revokes_the_access_this_computer_held_even_for_another_account() {
    let engine = Engine::start();
    let runner = Runner::new(&engine);
    let old = engine.grant_cli_access("start");
    std::fs::write(runner.home.join("cli-access"), format!("start:11111111-2222-4333-8444-555555555555:{old}")).unwrap();

    login_with(&runner, &engine, false, Some("read"));

    assert_eq!(engine.live_access(), [engine.access_tokens()[1].clone()]);
    assert_eq!(status_json(&runner).1["cliAccess"]["state"], "valid");
}

#[test]
fn login_keeps_the_old_access_when_the_new_one_cannot_be_stored() {
    let engine = Engine::start();
    let runner = Runner::new(&engine);
    login_with(&runner, &engine, false, Some("read"));
    std::fs::create_dir(runner.home.join("cli-access.new")).unwrap();

    let login = runner.start(&["login", "--no-browser"]);
    login.wait_for_output(USER_CODE);
    engine.approve_login_with(false, Some("read"));
    let done = login.finish();

    assert_eq!(done.code, 1, "{}{}", done.stdout, done.stderr);
    assert!(engine.live_access().contains(&engine.access_tokens()[0]));
}

#[test]
fn login_succeeds_and_says_what_to_revoke_when_the_old_access_cannot_be_revoked() {
    let engine = Engine::start();
    let runner = Runner::new(&engine);
    login_with(&runner, &engine, false, Some("read"));
    engine.fail_access_revokes(true);

    let login = runner.start(&["login", "--no-browser"]);
    login.wait_for_output(USER_CODE);
    engine.approve_login_with(false, Some("read"));
    let done = login.finish();

    assert_eq!(done.code, 0, "{}{}", done.stdout, done.stderr);
    assert!(done.stderr.contains("still valid") && done.stderr.contains("Runners list"), "{}", done.stderr);
}

#[test]
fn unpair_keeps_the_access_it_could_not_revoke_so_it_can_run_again() {
    let engine = Engine::start();
    let runner = Runner::new(&engine);
    login_with(&runner, &engine, true, Some("read"));
    engine.fail_access_revokes(true);

    let failed = runner.run(&["unpair"], "");

    assert_eq!(failed.code, 5, "{}{}", failed.stdout, failed.stderr);
    assert!(failed.stderr.contains("Runners list"), "{}", failed.stderr);
    assert_eq!(names_in_home(&runner), ["cli-access"]);

    engine.fail_access_revokes(false);
    let done = runner.run(&["unpair"], "");

    assert_eq!(done.code, 0, "{}{}", done.stdout, done.stderr);
    assert!(names_in_home(&runner).is_empty() && engine.live_access().is_empty());
}

#[test]
fn unpair_removes_both_and_a_revoked_cli_access_is_forgotten_by_status() {
    let engine = Engine::start();
    let runner = Runner::new(&engine);
    login_with(&runner, &engine, true, Some("read"));

    let done = runner.run(&["unpair", "--json"], "");

    assert_eq!(done.code, 0, "{}{}", done.stdout, done.stderr);
    let value: Value = serde_json::from_str(&done.stdout).unwrap();
    assert_eq!((value["wasPaired"].as_bool(), value["cliAccessRemoved"].as_bool()), (Some(true), Some(true)));
    assert!(names_in_home(&runner).is_empty());
    assert!(engine.live().is_empty());
    assert!(engine.live_access().is_empty());

    login_with(&runner, &engine, false, Some("read"));
    engine.revoke_all_cli_access();
    let (_, status) = status_json(&runner);
    assert_eq!(status["cliAccess"]["state"], "revoked");
    assert!(names_in_home(&runner).is_empty());
}

#[test]
fn elise_token_is_used_and_never_written_or_removed() {
    let engine = Engine::start();
    let granter = Runner::new(&engine);
    login_with(&granter, &engine, false, Some("start"));
    let token = engine.access_tokens()[0].clone();

    let mut given = Runner::new(&engine);
    given.env.push(("ELISE_TOKEN", token.clone()));
    let (code, status) = status_json(&given);
    assert_eq!(code, 0, "{status}");
    assert_eq!(
        status["cliAccess"],
        serde_json::json!({ "held": true, "state": "valid", "scope": null, "place": "variable", "mayRecordDecisions": null })
    );

    let login = given.start(&["login", "--no-browser"]);
    login.wait_for_output(USER_CODE);
    engine.approve_login_with(true, Some("read"));
    let done = login.finish();
    assert_eq!(done.code, 0, "{}{}", done.stdout, done.stderr);
    assert!(done.stderr.contains("ELISE_TOKEN is set"), "{}", done.stderr);
    assert_eq!(names_in_home(&given), ["token"]);

    let unpaired = given.run(&["unpair", "--json"], "");
    assert_eq!(unpaired.code, 0, "{}{}", unpaired.stdout, unpaired.stderr);
    let value: Value = serde_json::from_str(&unpaired.stdout).unwrap();
    assert_eq!(value["cliAccessRemoved"], false);
    assert!(names_in_home(&given).is_empty());
    assert!(engine.live_access().contains(&token));
    let (code, status) = status_json(&given);
    assert_eq!((code, status["cliAccess"]["state"].as_str()), (0, Some("valid")));
}
