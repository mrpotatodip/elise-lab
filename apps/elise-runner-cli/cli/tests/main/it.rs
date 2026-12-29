#[path = "../archives.rs"]
mod archives;
#[path = "../checkers.rs"]
mod checkers;
#[path = "../chef.rs"]
mod chef;
#[path = "../cli_access.rs"]
mod cli_access;
#[path = "../code_report.rs"]
mod code_report;
#[path = "../comments.rs"]
mod comments;
#[path = "../completions.rs"]
mod completions;
#[path = "../critic.rs"]
mod critic;
#[path = "../diff_scan.rs"]
mod diff_scan;
#[path = "../doctor.rs"]
mod doctor;
#[path = "../early_checks.rs"]
mod early_checks;
#[path = "../file_fixes.rs"]
mod file_fixes;
#[path = "../finding.rs"]
mod finding;
#[path = "../fix_check.rs"]
mod fix_check;
#[path = "../help.rs"]
mod help;
#[path = "../hunters.rs"]
mod hunters;
#[path = "../install.rs"]
mod install;
#[path = "../json.rs"]
mod json;
#[path = "../ledger.rs"]
mod ledger;
#[path = "../local_work.rs"]
mod local_work;
#[path = "../login.rs"]
mod login;
#[path = "../manage.rs"]
mod manage;
#[path = "../one_setting.rs"]
mod one_setting;
#[path = "../opencode.rs"]
mod opencode;
#[path = "../outages.rs"]
mod outages;
#[path = "../pairing.rs"]
mod pairing;
#[path = "../parse.rs"]
mod parse;
#[path = "../readme.rs"]
mod readme;
#[path = "../repos.rs"]
mod repos;
#[path = "../results.rs"]
mod results;
#[path = "../resumed_jobs.rs"]
mod resumed_jobs;
#[path = "../retry.rs"]
mod retry;
#[path = "../routes.rs"]
mod routes;
#[path = "../run.rs"]
mod run;
#[path = "../run_events.rs"]
mod run_events;
#[path = "../scan.rs"]
mod scan;
#[path = "../scans.rs"]
mod scans;
#[path = "../shape.rs"]
mod shape;
#[path = "../skill.rs"]
mod skill;
#[path = "../spans.rs"]
mod spans;
#[path = "../start_hint.rs"]
mod start_hint;
#[path = "../support/mod.rs"]
mod support;
#[path = "../triage.rs"]
mod triage;
#[path = "../usage.rs"]
mod usage;
#[path = "../work.rs"]
mod work;

#[test]
fn every_test_file_is_part_of_this_binary() {
    let listed = include_str!("it.rs");
    let tests = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");
    for entry in std::fs::read_dir(tests).unwrap() {
        let name = entry.unwrap().file_name().into_string().unwrap();
        if name.ends_with(".rs") {
            assert!(listed.contains(&format!("\"../{name}\"")), "tests/{name} is not listed in tests/main/it.rs, so it never runs");
        }
    }
}
