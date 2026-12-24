use crate::support;

use elise_runner_cli::args::{self, Parsed};
use elise_runner_cli::help;
use serde_json::Value;
use support::{Engine, Runner};

fn offline_runner() -> Runner {
    let mut runner = Runner::new(&Engine::start());
    runner.url = Engine::unreachable_url();
    runner
}

fn table(runner: &Runner) -> Value {
    let output = runner.run(&["commands", "--json"], "");
    assert_eq!(output.code, 0, "{}", output.stderr);
    serde_json::from_str(&output.stdout).expect("commands --json prints one JSON object")
}

fn texts<'a>(value: &'a Value, key: &str) -> Vec<&'a str> {
    value[key].as_array().unwrap().iter().map(|item| item.as_str().unwrap()).collect()
}

#[test]
fn commands_with_a_name_prints_that_command_only() {
    let runner = offline_runner();

    let one = runner.run(&["commands", "report", "--json"], "");
    let unknown = runner.run(&["commands", "nope", "--json"], "");

    let one: Value = serde_json::from_str(&one.stdout).expect("one JSON object");
    assert_eq!(one["commands"].as_array().unwrap().len(), 1);
    assert_eq!(one["commands"][0]["name"], "report");
    assert_eq!(unknown.code, 2);
}

#[test]
fn every_command_page_has_what_a_caller_needs() {
    let runner = offline_runner();
    let table = table(&runner);
    let commands = table["commands"].as_array().unwrap();
    assert!(commands.len() >= 9, "{commands:?}");

    for command in commands {
        let name = command["name"].as_str().unwrap();
        let page = runner.run(&[name, "--help"], "");
        assert_eq!(page.code, 0, "{name}: {}", page.stderr);
        let page = page.stdout;
        assert!(page.contains(command["summary"].as_str().unwrap()), "{name} summary:\n{page}");
        assert!(page.contains(command["usage"].as_str().unwrap()), "{name} usage:\n{page}");
        assert!(page.contains(command["needs"].as_str().unwrap()), "{name} needs:\n{page}");
        assert!(page.contains(command["json"].as_str().unwrap()), "{name} JSON shape:\n{page}");
        for flag in command["flags"].as_array().unwrap() {
            let flag_name = flag["name"].as_str().unwrap();
            assert!(page.contains(flag_name), "{name} {flag_name}:\n{page}");
            assert!(page.contains(flag["default"].as_str().unwrap()), "{name} {flag_name} default:\n{page}");
            assert!(page.contains(flag["cost"].as_str().unwrap()), "{name} {flag_name} cost:\n{page}");
        }
        let examples = texts(command, "examples");
        assert!((2..=4).contains(&examples.len()), "{name}: {examples:?}");
        assert!(examples.iter().any(|example| example.contains("--json")), "{name} has no --json example");
        assert!(examples.iter().any(|example| example.contains("# CI")), "{name} has no CI example");
        for example in examples {
            assert!(page.contains(example), "{name} example:\n{page}");
        }
        for code in command["exits"].as_array().unwrap() {
            assert!(page.contains(&format!("{}  ", code)), "{name} exit {code}:\n{page}");
        }
    }
}

#[test]
fn the_parser_accepts_exactly_the_flags_the_table_lists() {
    let table = help::commands_json(None);
    let commands = table["commands"].as_array().unwrap();
    let mut every_flag: Vec<&str> = vec!["--zz-undocumented", "--parallel", "--yes", "--once", "--json"];
    for command in commands {
        for flag in command["flags"].as_array().unwrap() {
            every_flag.push(flag["name"].as_str().unwrap());
        }
    }

    for command in commands {
        let name = command["name"].as_str().unwrap();
        if name == "help" {
            continue;
        }
        let listed: Vec<&str> = command["flags"].as_array().unwrap().iter().map(|flag| flag["name"].as_str().unwrap()).collect();
        for flag in &every_flag {
            let mut args = vec![name];
            if matches!(name, "pair" | "resume") {
                args.push("X");
            }
            args.push(flag);
            if *flag == "--parallel" {
                args.push("2");
            }
            let args: Vec<String> = args.into_iter().map(String::from).collect();
            let problem = match args::parse(&args) {
                Parsed::Usage(problem) | Parsed::Fixable { problem, .. } => problem,
                _ => String::new(),
            };
            let refused = problem.contains("does not take");
            assert_eq!(!refused, listed.contains(flag), "{name} {flag}: {problem}");
        }
    }
}

#[test]
fn a_flag_the_command_does_not_list_exits_2() {
    let runner = offline_runner();

    let output = runner.run(&["status", "--zz-undocumented"], "");

    assert_eq!(output.code, 2);
    assert!(output.stderr.contains("`status` does not take `--zz-undocumented`"), "{}", output.stderr);
}

#[test]
fn the_table_holds_the_exit_codes_and_every_topic_renders() {
    let runner = offline_runner();
    let table = table(&runner);
    let codes: Vec<i64> = table["exitCodes"].as_array().unwrap().iter().map(|code| code["code"].as_i64().unwrap()).collect();
    assert_eq!(codes, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    let topics = table["topics"].as_array().unwrap();
    let names: Vec<&str> = topics.iter().map(|topic| topic["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["auth", "exit-codes", "json", "profiles", "repos", "ids", "agents"]);
    for topic in names {
        let page = runner.run(&["help", topic], "");
        assert_eq!(page.code, 0, "{topic}: {}", page.stderr);
        assert!(!page.stdout.trim().is_empty(), "{topic}");
    }
    let exit_page = runner.run(&["help", "exit-codes"], "");
    assert!(exit_page.stdout.contains("7  run --once: a Scan was stopped from Elise"), "{}", exit_page.stdout);
}

#[test]
fn the_top_help_groups_commands_one_line_each() {
    let runner = offline_runner();
    let table = table(&runner);

    let help = runner.run(&["--help"], "");

    assert_eq!(help.code, 0);
    for command in table["commands"].as_array().unwrap() {
        let (name, summary) = (command["typed"].as_str().unwrap(), command["summary"].as_str().unwrap());
        let listed = help.stdout.lines().any(|found| found.trim_start().strip_prefix(name).is_some_and(|rest| rest.trim() == summary));
        assert!(listed, "{name} {summary}\n{}", help.stdout);
    }
    assert!(help.stdout.contains("Run Scans:"), "{}", help.stdout);
}

#[test]
fn every_name_in_the_top_help_lists_has_a_space_before_its_summary() {
    let runner = offline_runner();
    let table = table(&runner);

    let help = runner.run(&["--help"], "");

    assert_eq!(help.code, 0);
    let entries = table["commands"].as_array().unwrap().iter().chain(table["topics"].as_array().unwrap());
    for entry in entries {
        let name = entry["typed"].as_str().or(entry["name"].as_str()).unwrap();
        let summary = entry["summary"].as_str().unwrap();
        let line = help
            .stdout
            .lines()
            .find(|found| found.trim_start().starts_with(name) && found.contains(summary))
            .unwrap_or_else(|| panic!("{name} not listed:\n{}", help.stdout));
        let after_name = line.trim_start().strip_prefix(name).unwrap();
        assert!(after_name.starts_with(' '), "no space after `{name}`: {line}");
    }
}

#[test]
fn no_help_page_runs_a_sentence_into_the_next() {
    let runner = offline_runner();
    let table = table(&runner);
    let mut pages = vec![("--help".to_string(), runner.run(&["--help"], "").stdout)];
    for command in table["commands"].as_array().unwrap() {
        let name = command["name"].as_str().unwrap();
        pages.push((name.to_string(), runner.run(&[name, "--help"], "").stdout));
    }
    for topic in table["topics"].as_array().unwrap() {
        let name = topic["name"].as_str().unwrap();
        pages.push((format!("help {name}"), runner.run(&["help", name], "").stdout));
    }

    for (page, text) in pages {
        let chars: Vec<char> = text.chars().collect();
        for at in 1..chars.len().saturating_sub(1) {
            let glued = chars[at] == '.' && chars[at + 1].is_ascii_uppercase() && chars[at - 1].is_ascii_lowercase();
            let near: String = chars[at.saturating_sub(15)..(at + 15).min(chars.len())].iter().collect();
            assert!(!glued, "{page}: sentence run together near `{near}`");
        }
    }
}

#[test]
fn every_command_has_a_typed_form_beside_its_unchanged_name() {
    let runner = offline_runner();
    let table = table(&runner);

    let pairs: Vec<(&str, &str)> = table["commands"]
        .as_array()
        .unwrap()
        .iter()
        .map(|command| (command["name"].as_str().unwrap(), command["typed"].as_str().unwrap_or("")))
        .collect();

    assert!(pairs.contains(&("scan-show", "scan show")), "{pairs:?}");
    assert!(pairs.contains(&("projects-crosscheck", "projects crosscheck")), "{pairs:?}");
    assert!(pairs.contains(&("status", "status")), "{pairs:?}");
}

#[test]
fn the_top_help_and_a_command_page_print_the_typed_form_not_the_hyphen_one() {
    let runner = offline_runner();

    let help = runner.run(&["--help"], "");
    let page = runner.run(&["scan-show", "--help"], "");

    assert!(help.stdout.lines().any(|line| line.trim_start().starts_with("scan show ")), "{}", help.stdout);
    assert!(help.stdout.lines().any(|line| line.trim_start().starts_with("projects crosscheck ")), "{}", help.stdout);
    assert!(!help.stdout.contains("scan-show") && !help.stdout.contains("projects-crosscheck"), "{}", help.stdout);
    assert!(page.stdout.starts_with("elise scan show: "), "{}", page.stdout);
}

#[test]
fn the_hyphen_form_still_runs_and_gives_what_the_typed_form_gives() {
    let runner = Runner::new(&Engine::start());

    let typed = runner.run(&["scan", "show", "0dddddddd", "--json"], "");
    let hyphen = runner.run(&["scan-show", "0dddddddd", "--json"], "");

    assert_eq!(hyphen.code, typed.code, "{}", hyphen.stderr);
    assert_eq!(hyphen.stdout, typed.stdout);
}

#[test]
fn a_mistyped_command_suggests_the_right_one_and_exits_2() {
    let runner = offline_runner();

    let output = runner.run(&["stauts"], "");

    assert_eq!(output.code, 2);
    assert!(output.stderr.contains("Did you mean `elise status`?"), "{}", output.stderr);
}

#[test]
fn an_unknown_topic_exits_2() {
    let runner = offline_runner();

    let output = runner.run(&["help", "nonsense"], "");

    assert_eq!(output.code, 2);
    assert!(output.stderr.contains("no help for `nonsense`"), "{}", output.stderr);
}

const PINNED_EXIT_CODES: [(i64, &str, &str); 11] = [
    (0, "ok", "success; status: connected"),
    (1, "error", "an error"),
    (2, "usage", "bad command-line usage"),
    (3, "unpaired", "this computer has no token"),
    (4, "revoked", "Elise rejected the token"),
    (5, "offline", "Elise could not be reached"),
    (6, "nothing_to_claim", "run --once: nothing to claim"),
    (7, "stopped_from_elise", "run --once: a Scan was stopped from Elise"),
    (8, "timeout", "scan --wait: --timeout ran out; the Scan keeps running"),
    (9, "partial_scan", "scan --wait: the Scan ended as a Partial Scan"),
    (10, "findings_at_or_above", "scan --wait --fail-on: a finding at or above the severity"),
];

#[test]
fn the_exit_code_table_is_pinned_and_shown_in_all_four_places() {
    let runner = offline_runner();
    let table = table(&runner);

    let json: Vec<(i64, &str, &str)> = table["exitCodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|code| (code["code"].as_i64().unwrap(), code["name"].as_str().unwrap(), code["meaning"].as_str().unwrap()))
        .collect();
    assert_eq!(json, PINNED_EXIT_CODES);

    let top_help = runner.run(&["--help"], "").stdout;
    let topic = runner.run(&["help", "exit-codes"], "").stdout;
    let readme = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/README.md")).unwrap();
    for (code, _, meaning) in PINNED_EXIT_CODES {
        let line = format!("  {code}  {meaning}");
        assert!(top_help.lines().any(|found| found == line), "--help lacks `{line}`:\n{top_help}");
        assert!(topic.lines().any(|found| found == line), "help exit-codes lacks `{line}`:\n{topic}");
        let row = format!("| {code} | {meaning} |");
        assert!(readme.lines().any(|found| found == row), "README lacks `{row}`");
    }
}

#[test]
fn a_flag_before_the_command_still_shows_the_commands_page_and_skill_names_its_subcommand() {
    let runner = Runner::new(&Engine::start());

    let page = runner.run(&["--no-input", "pair", "--help"], "");
    let short = runner.run(&["--json", "run", "-h"], "");
    let skill = runner.run(&["skill", "bogus"], "");

    assert!(page.stdout.contains("elise pair"), "{}", page.stdout);
    assert!(short.stdout.contains("elise run"), "{}", short.stdout);
    assert_eq!(skill.code, 2);
    assert!(skill.stderr.contains("elise skill install"), "{}", skill.stderr);
}

#[cfg(debug_assertions)]
fn parse_only(args: &[&str]) -> support::Output {
    let mut runner = offline_runner();
    runner.env.push(("ELISE_PARSE_ONLY", "1".to_string()));
    runner.run(args, "")
}

#[cfg(debug_assertions)]
#[test]
fn parse_only_prints_the_parsed_command_and_runs_nothing() {
    let output = parse_only(&["scan", "o/n", "--branch", "feature-x", "--json"]);

    assert_eq!(output.code, 0, "{}", output.stderr);
    assert_eq!(output.stdout.trim_end().lines().count(), 1);
    let line: Value = serde_json::from_str(output.stdout.trim_end()).expect("one JSON line");
    let parsed = line["parsed"].as_str().expect("a parsed string");
    assert!(parsed.contains("feature-x") && parsed.contains("o/n"), "{parsed}");
}

#[cfg(debug_assertions)]
#[test]
fn parse_only_keeps_a_usage_error_and_prints_help_as_usual() {
    let bad = parse_only(&["status", "--nope"]);
    let help = parse_only(&["status", "--help"]);

    assert_eq!((bad.code, bad.stdout.as_str()), (2, ""));
    assert!(bad.stderr.contains("does not take `--nope`"), "{}", bad.stderr);
    assert!(help.stdout.contains("elise status"), "{}", help.stdout);
}

#[cfg(debug_assertions)]
#[test]
fn parse_only_marks_a_debug_build_by_printing_no_version() {
    let marked = parse_only(&["--version"]);

    assert_eq!(marked.code, 0, "{}", marked.stderr);
    assert_eq!(marked.stdout.trim_end(), r#"{"parsed":"Version"}"#);
}
