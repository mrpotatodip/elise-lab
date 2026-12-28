use crate::support;

use serde_json::Value;
use std::path::{Path, PathBuf};
use support::{Engine, Runner};

fn runner() -> Runner {
    let mut runner = Runner::new(&Engine::start());
    runner.url = Engine::unreachable_url();
    runner
}

fn target(runner: &Runner) -> PathBuf {
    runner.home.join("skills-folder")
}

fn install(runner: &Runner, dir: &Path) -> support::Output {
    runner.run(&["skill", "install", "--dir", dir.to_str().unwrap()], "")
}

fn table(runner: &Runner) -> Value {
    let output = runner.run(&["commands", "--json"], "");
    serde_json::from_str(&output.stdout).expect("commands --json prints one JSON object")
}

#[test]
fn install_writes_a_skill_file_with_frontmatter_into_the_folder_given() {
    let runner = runner();
    let dir = target(&runner);
    let output = install(&runner, &dir);
    assert_eq!(output.code, 0, "{}", output.stderr);
    let text = std::fs::read_to_string(dir.join("SKILL.md")).expect("SKILL.md is in the folder given");
    let mut lines = text.lines();
    assert_eq!(lines.next(), Some("---"));
    let front: Vec<&str> = lines.by_ref().take_while(|line| *line != "---").collect();
    assert!(front.contains(&"name: elise"), "{front:?}");
    let description = front.iter().find_map(|line| line.strip_prefix("description: ")).expect("a description");
    for word in ["scan", "audit", "check", "fix", "Elise"] {
        assert!(description.contains(word), "the description does not load for `{word}`: {description}");
    }
}

#[test]
fn the_job_file_points_to_the_command_list_installed_beside_it() {
    let runner = runner();
    let dir = target(&runner);
    install(&runner, &dir);
    let job = std::fs::read_to_string(dir.join("SKILL.md")).unwrap();
    assert!(job.contains("](commands.md)"), "{job}");
    assert!(dir.join("commands.md").is_file());
}

#[test]
fn the_job_file_names_only_commands_and_flags_the_cli_has() {
    let runner = runner();
    let table = table(&runner);
    let dir = target(&runner);
    install(&runner, &dir);
    let job = std::fs::read_to_string(dir.join("SKILL.md")).unwrap();
    let body = job.splitn(3, "---\n").nth(2).expect("a body after the frontmatter");
    assert!(!body.replace("[the command list](commands.md)", "").contains('['), "a name is still a placeholder:\n{body}");

    let command = |name: &str| table["commands"].as_array().unwrap().iter().find(|command| command["name"].as_str() == Some(name));
    let takes = |name: &str, flag: &str| {
        command(name).is_some_and(|command| command["flags"].as_array().unwrap().iter().any(|known| known["name"] == flag))
    };
    let mut named = Vec::new();
    for span in body.split('`').skip(1).step_by(2) {
        let words: Vec<&str> = span.split_whitespace().collect();
        let (name, rest) = match words.as_slice() {
            ["elise", "<command>", ..] => continue,
            ["elise", first, second, rest @ ..] if command(&format!("{first}-{second}")).is_some() => (format!("{first}-{second}"), rest),
            ["elise", first, rest @ ..] => (first.to_string(), rest),
            [flag, ..] if flag.starts_with("--") => ("scan".to_string(), words.as_slice()),
            _ => continue,
        };
        assert!(command(&name).is_some(), "`{span}` names no command");
        for flag in rest.iter().filter(|word| word.starts_with("--")) {
            assert!(takes(&name, flag), "`{span}`: `{name}` does not take {flag}");
        }
        named.extend(rest.iter().filter(|word| word.starts_with("--")).map(|flag| format!("{name} {flag}")));
        named.push(name);
    }
    for needed in ["runners", "diff", "scan --run", "scan --require-pushed", "scan --fix-check"] {
        assert!(named.iter().any(|found| found == needed), "the job file never names {needed}: {named:?}");
    }
}

#[test]
fn the_command_list_covers_every_command_flag_exit_code_and_json_shape_of_the_table() {
    let runner = runner();
    let table = table(&runner);
    let dir = target(&runner);
    install(&runner, &dir);
    let text = std::fs::read_to_string(dir.join("commands.md")).expect("commands.md is beside SKILL.md");
    for command in table["commands"].as_array().unwrap() {
        let name = command["name"].as_str().unwrap();
        for field in ["summary", "usage", "json"] {
            let want = command[field].as_str().unwrap();
            assert!(text.contains(want), "skill lacks {name} {field}: {want}");
        }
        for flag in command["flags"].as_array().unwrap() {
            let flag = flag["name"].as_str().unwrap();
            assert!(text.contains(flag), "skill lacks {name} {flag}");
        }
        for example in command["examples"].as_array().unwrap() {
            assert!(text.contains(example.as_str().unwrap()), "skill lacks a {name} example");
        }
    }
    for code in table["exitCodes"].as_array().unwrap() {
        assert!(text.contains(code["meaning"].as_str().unwrap()), "skill lacks exit code {code}");
    }
    assert!(text.contains("--json") && text.contains("--no-input"));
}

#[test]
fn install_writes_to_the_configured_claude_folder_else_to_the_home_folder() {
    for configured in [true, false] {
        let mut runner = runner();
        let person = runner.home.join("person");
        let claude = runner.home.join("other-claude");
        runner.env.push(("HOME", person.display().to_string()));
        let empty_means_unset = String::new();
        runner.env.push(("CLAUDE_CONFIG_DIR", if configured { claude.display().to_string() } else { empty_means_unset }));
        let home_cannot_be_moved_by_a_test = cfg!(windows);
        if !configured && home_cannot_be_moved_by_a_test {
            continue;
        }

        let output = runner.run(&["skill", "install"], "");

        assert_eq!(output.code, 0, "{}", output.stderr);
        let folder = if configured { claude } else { person.join(".claude") };
        let file = folder.join("skills").join("elise").join("SKILL.md");
        assert!(file.is_file(), "configured {configured}: {}", output.stdout);
    }
}

#[test]
fn an_installed_file_that_differs_is_named_with_the_update_command_and_left_alone() {
    const WARNING: &str = "Your installed Elise skill is out of date. Run `elise skill install` to update it.";
    for (installed, name, edited, told) in [
        (false, "SKILL.md", false, false),
        (true, "SKILL.md", false, false),
        (true, "SKILL.md", true, true),
        (true, "commands.md", true, true),
    ] {
        let runner = runner();
        let file = runner.home.join("claude-config").join("skills").join("elise").join(name);
        if installed {
            assert_eq!(runner.run(&["skill", "install"], "").code, 0);
        }
        if edited {
            std::fs::write(&file, "from an older elise").unwrap();
        }

        let output = runner.run(&["status", "--json"], "");

        assert_eq!(output.stderr.contains(WARNING), told, "installed {installed}, {name} edited {edited}: {}", output.stderr);
        serde_json::from_str::<Value>(&output.stdout).expect("standard output stays one JSON object");
        if edited {
            assert_eq!(std::fs::read_to_string(&file).unwrap(), "from an older elise");
        }
    }
}

#[test]
fn installing_twice_replaces_the_file() {
    let runner = runner();
    let dir = target(&runner);
    install(&runner, &dir);
    std::fs::write(dir.join("SKILL.md"), "stale").unwrap();
    let second = install(&runner, &dir);
    assert_eq!(second.code, 0, "{}", second.stderr);
    let text = std::fs::read_to_string(dir.join("SKILL.md")).unwrap();
    assert!(text.starts_with("---\n"), "{text}");
    assert!(!text.contains("stale"));
}

#[test]
fn install_prints_a_snippet_for_agents_md_and_names_the_file_written() {
    let runner = runner();
    let dir = target(&runner);
    let output = install(&runner, &dir);
    assert!(output.stdout.contains("AGENTS.md"), "{}", output.stdout);
    assert!(output.stdout.contains("elise commands --json"), "{}", output.stdout);
    let (_, snippet) = output.stdout.split_once("add:\n").expect("the snippet follows");
    let job = dir.join("SKILL.md").display().to_string();
    assert!(snippet.contains(&job), "the snippet does not point to the job file: {snippet}");
    assert!(snippet.contains("`--yes` only after"), "{snippet}");
}

#[test]
fn the_help_form_the_job_file_names_works_for_a_command_of_two_words() {
    let runner = runner();
    let dir = target(&runner);
    install(&runner, &dir);
    let job = std::fs::read_to_string(dir.join("SKILL.md")).unwrap();
    let form = job.split('`').skip(1).step_by(2).find(|span| span.contains("<command>")).expect("a help form");

    let words: Vec<&str> = form.replace("<command>", "repos add").leak().split_whitespace().skip(1).collect();
    let output = runner.run(&words, "");

    assert_eq!(output.code, 0, "{form}: {}", output.stderr);
    assert!(output.stdout.contains("elise repos add <url>"), "{form}: {}", output.stdout);
}

#[test]
fn install_with_json_prints_one_object_with_the_path_and_the_snippet() {
    let runner = runner();
    let dir = target(&runner);
    let output = runner.run(&["skill", "install", "--dir", dir.to_str().unwrap(), "--json"], "");
    assert_eq!(output.code, 0, "{}", output.stderr);
    let result: Value = serde_json::from_str(&output.stdout).expect("one JSON object");
    assert_eq!(result["ok"], true);
    assert_eq!(result["exitCode"], 0);
    assert_eq!(result["path"], dir.join("SKILL.md").to_str().unwrap());
    assert!(result["snippet"].as_str().unwrap().contains("elise commands --json"));
}

#[test]
fn a_folder_that_cannot_be_written_fails_with_exit_1_and_a_json_error() {
    let runner = runner();
    let blocker = runner.home.join("a-file");
    std::fs::write(&blocker, "x").unwrap();
    let dir = blocker.join("inside");
    let output = runner.run(&["skill", "install", "--dir", dir.to_str().unwrap(), "--json"], "");
    assert_eq!(output.code, 1);
    let result: Value = serde_json::from_str(&output.stdout).unwrap();
    assert_eq!(result["ok"], false);
    assert_eq!(result["error"]["code"], "write_failed");
}

#[test]
fn skill_without_install_or_with_a_missing_dir_value_exits_2() {
    let runner = runner();
    let bare = runner.run(&["skill"], "");
    assert_eq!(bare.code, 2);
    assert!(bare.stderr.contains("install"), "{}", bare.stderr);
    let missing = runner.run(&["skill", "install", "--dir"], "");
    assert_eq!(missing.code, 2);
    assert!(missing.stderr.contains("--dir"), "{}", missing.stderr);
}

const READING_ORDER: [&str; 4] =
    ["findings --summary --json", "findings --json --fields short --limit", "elise finding <fingerprint>", "scans --limit"];

fn in_order(text: &str, steps: usize) {
    let mut from = 0;
    for step in &READING_ORDER[..steps] {
        let at = text[from..].find(step).unwrap_or_else(|| panic!("`{step}` missing or out of order in:\n{text}"));
        from += at + step.len();
    }
}

#[test]
fn help_agents_and_the_installed_skill_teach_the_cheap_reading_order() {
    let runner = runner();
    in_order(&runner.run(&["help", "agents"], "").stdout, 4);
    let dir = target(&runner);
    install(&runner, &dir);
    in_order(&std::fs::read_to_string(dir.join("SKILL.md")).unwrap(), 4);
    in_order(&std::fs::read_to_string(dir.join("commands.md")).unwrap(), 4);
}

#[test]
fn the_job_file_checks_that_the_repo_is_private_and_asks_before_it_files_an_issue() {
    let runner = runner();
    let dir = target(&runner);
    install(&runner, &dir);
    let job = std::fs::read_to_string(dir.join("SKILL.md")).unwrap();
    let (_, section) = job.split_once("## File Findings as issues").expect("a section on issues");
    let at = |step: &str| section.find(step).unwrap_or_else(|| panic!("`{step}` missing in:\n{section}"));

    let files_an_issue = at("gh issue create");

    for guard in [
        "`gh repo view <owner/name> --json isPrivate`",
        "`src repo view <owner/name> --json isPrivate`",
        "file nothing",
        "ASK \"file these?\"",
    ] {
        assert!(at(guard) < files_an_issue, "`{guard}` comes too late in:\n{section}");
    }
}

#[test]
fn every_rule_of_the_job_file_is_a_bullet_on_its_own_line() {
    let runner = runner();
    let dir = target(&runner);
    install(&runner, &dir);
    let job = std::fs::read_to_string(dir.join("SKILL.md")).unwrap();

    let rules: Vec<&str> =
        job.lines().skip_while(|line| *line != "Rules for the whole job:").skip(1).take_while(|line| !line.is_empty()).collect();

    assert!(rules.len() >= 5, "{job}");
    for rule in rules {
        assert!(rule.starts_with("- ") && !rule.contains(".- "), "a rule is joined to another or is not a bullet: {rule}");
    }
}
