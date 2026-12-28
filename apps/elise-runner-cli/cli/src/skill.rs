use crate::json;
use crate::table::{flags, json_shape, COMMANDS, EXIT_CODES, GROUPS, TOPICS};
use crate::Exit;
use std::path::{Path, PathBuf};

const JOB: &str = include_str!("job.md");

fn job() -> String {
    JOB.replace("\r\n", "\n")
}

fn command_list() -> String {
    let mut text = "# The Elise CLI\n\n".to_string();
    text.push_str(
        "`elise` is the command-line program of EliseLAB. It acts as a Runner: it claims Scans from Elise and runs them on this computer with the person's own Claude. This file is generated from the program's own command table. Run `elise commands <name> --json` for one command as a JSON object (`elise commands --json` for all of them), and `elise <command> --help` for a full page.\n\n",
    );
    text.push_str("## Rules for an agent\n\n");
    text.push_str("- Add `--json` to a command. It prints one JSON object on standard output with `schemaVersion`, `ok` and `exitCode`; prose goes to standard error. `run --json` prints one object per line (`finding` events arrive per Phase, just before `phase_finished`, not live); if `run` ends without a Scan it prints one failure object.\n");
    text.push_str("- Read results the cheap way. First `elise findings --summary --json` (counts only). Then `elise findings --json --fields short --limit N` for a short list. Then `elise finding <fingerprint>` for the one or two findings you work on. Use `elise scans --limit N`, not the whole list of Scans.\n");
    text.push_str("- Read the exit code. It equals `exitCode` in the JSON. A failure is `{ ok: false, error: { code, message, next } }`, and `next` is the command to run.\n");
    text.push_str("- Never wait for input. With no terminal on stdin, or with `--no-input`, the program never asks a question; a command that needs an answer exits 2 and names the flag that gives it (`pair` needs `--yes`).\n");
    text.push_str("- No command prints a token, except `pair --print-token`. Never put a token in a log or a message.\n");
    text.push_str("- A command that costs money or time says so under its flags. Do not run it unless the person asked for it.\n\n");
    text.push_str("## Exit codes\n\nA code is only ever added, never changed.\n\n");
    for (code, name, meaning) in EXIT_CODES {
        text.push_str(&format!("- {code} {name}: {meaning}\n"));
    }
    text.push_str("\n## Commands\n");
    for group in GROUPS {
        for spec in COMMANDS.iter().filter(|spec| spec.group == *group) {
            command_section(&mut text, spec);
        }
    }
    for spec in COMMANDS.iter().filter(|spec| !GROUPS.contains(&spec.group)) {
        command_section(&mut text, spec);
    }
    text.push_str("\n## Help topics\n\nRun `elise help <topic>`.\n\n");
    for topic in TOPICS {
        text.push_str(&format!("- {}: {}\n", topic.name, topic.summary));
    }
    text
}

fn command_section(text: &mut String, spec: &crate::table::Spec) {
    text.push_str(&format!("\n### elise {}\n\n{}\n\n{}\n\n", crate::table::typed(spec), spec.summary, spec.about));
    text.push_str(&format!("Usage: `{}`\n\nNeeds: {}\n\n", spec.usage, spec.needs));
    text.push_str("Flags:\n");
    for flag in flags(spec) {
        let value = flag.value.map(|value| format!(" <{value}>")).unwrap_or_default();
        let short = flag.short.map(|short| format!(", {short}")).unwrap_or_default();
        text.push_str(&format!("- `{}{value}`{short}: {} Default: {}. Cost: {}\n", flag.name, flag.about, flag.default, flag.cost));
    }
    for (name, about) in spec.env {
        text.push_str(&format!("- environment {name}: {about}\n"));
    }
    let exits: Vec<String> = spec.exits.iter().map(i32::to_string).collect();
    text.push_str(&format!("\nExit codes: {}\n\nJSON: {}\n\nExamples:\n", exits.join(", "), json_shape(spec)));
    for example in spec.examples {
        text.push_str(&format!("    {example}\n"));
    }
}

pub fn snippet(job_file: &Path) -> String {
    format!(
        "\
## Elise CLI

To scan, report, fix or file issues with Elise, first read {} and follow it.
For other work with the `elise` command, run `elise commands` for the list, then `elise commands <name> --json` for one command (`elise commands --json` prints all, which is long).
Add `--json` and `--no-input` to a command and read the exit code. Ask the person before you start a Scan or change anything, and add `--yes` only after their yes.
Never print a token. Run `elise skill install` to refresh the installed files.",
        job_file.display()
    )
}

const SKILL_FILE: &str = "SKILL.md";
const COMMANDS_FILE: &str = "commands.md";

fn configured_dir() -> Option<PathBuf> {
    let claude = std::env::var_os("CLAUDE_CONFIG_DIR").filter(|dir| !dir.is_empty()).map(PathBuf::from);
    Some(claude.or_else(|| dirs::home_dir().map(|home| home.join(".claude")))?.join("skills").join("elise"))
}

fn files() -> Vec<(&'static str, String)> {
    vec![(SKILL_FILE, job()), (COMMANDS_FILE, command_list())]
}

pub enum Installed {
    No,
    Current(PathBuf),
    OutOfDate(PathBuf),
}

pub fn installed() -> Installed {
    let Some(dir) = configured_dir() else {
        return Installed::No;
    };
    let files = files();
    if !files.iter().any(|(name, _)| dir.join(name).exists()) {
        return Installed::No;
    }
    if files.iter().all(|(name, text)| std::fs::read(dir.join(name)).is_ok_and(|found| found == text.as_bytes())) {
        Installed::Current(dir)
    } else {
        Installed::OutOfDate(dir)
    }
}

pub fn warn_if_out_of_date() {
    if let Installed::OutOfDate(_) = installed() {
        eprintln!("Your installed Elise skill is out of date. Run `elise skill install` to update it.");
    }
}

pub fn install(dir: Option<&str>, json: bool) -> Exit {
    let Some(dir) = dir.map(PathBuf::from).or_else(configured_dir) else {
        return failed(json, "this computer has no home folder; give one with --dir");
    };
    for (name, text) in files() {
        let file = dir.join(name);
        if let Err(why) = std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(&file, text)) {
            return failed(json, &format!("could not write {}: {why}", file.display()));
        }
    }
    let file = dir.join(SKILL_FILE);
    let snippet = snippet(&file);
    if json {
        let fields = serde_json::json!({ "path": file.display().to_string(), "snippet": snippet });
        return json::emit(Exit::Ok, fields, None);
    }
    for (name, _) in files() {
        println!("Wrote {}", dir.join(name).display());
    }
    println!("\nFor AGENTS.md or CLAUDE.md, add:\n\n{snippet}");
    Exit::Ok
}

fn failed(json: bool, message: &str) -> Exit {
    eprintln!("elise: {message}");
    if json {
        let failure = json::Failure { code: "write_failed", message, next: "elise skill install --dir <path>", retry: None };
        return json::emit(Exit::Error, serde_json::json!({}), Some(failure));
    }
    Exit::Error
}
