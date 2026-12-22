use elise_runner_cli::args::{self, Command, Parsed};
use elise_runner_cli::comments_args::Request as Comments;
use elise_runner_cli::line;
use elise_runner_cli::manage_args::Request as Manage;
use elise_runner_cli::results_args::Request as Results;
use elise_runner_cli::scan_args::ScanArgs;
use elise_runner_cli::table::{self, Words};
use elise_runner_cli::triage::Request as Triage;
use elise_runner_cli::usage_args::Request as Usage;

fn parse(args: &[&str]) -> Parsed {
    let owned: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
    args::parse(&owned)
}

fn describe(parsed: &Parsed) -> String {
    match parsed {
        Parsed::Command(command) => format!("{command:?}"),
        Parsed::Help => "help".to_string(),
        Parsed::Page(spec) => format!("page {}", spec.name),
        Parsed::Topic(topic) => format!("topic {}", topic.name),
        Parsed::Commands { json, markdown, only } => {
            format!("commands json={json} markdown={markdown} only={:?}", only.map(|spec| spec.name))
        }
        Parsed::Completions(shell) => format!("completions {shell}"),
        Parsed::Version => "version".to_string(),
        Parsed::Usage(message) | Parsed::Fixable { problem: message, .. } => format!("usage: {message}"),
        Parsed::Chef(_) => "chef".to_string(),
    }
}

fn shown(args: &[&str]) -> String {
    describe(&parse(args))
}

fn command(args: &[&str]) -> Command {
    match parse(args) {
        Parsed::Command(command) => command,
        other => panic!("{args:?} did not parse to a command: {}", describe(&other)),
    }
}

fn usage(args: &[&str]) -> String {
    match parse(args) {
        Parsed::Usage(message) | Parsed::Fixable { problem: message, .. } => message,
        other => panic!("{args:?} was not a usage error: {}", describe(&other)),
    }
}

fn scan(args: ScanArgs) -> Command {
    Command::Scan(Box::new(args))
}

fn text(value: &str) -> Option<String> {
    Some(value.to_string())
}

fn word(value: &str) -> String {
    value.to_string()
}

#[test]
fn every_command_parses_its_plain_form() {
    let cases: Vec<(Vec<&str>, Command)> = vec![
        (vec!["pair", "CODE-1"], Command::Pair { code: word("CODE-1"), yes: false, print_token: false, json: false }),
        (vec!["login"], Command::Login { no_browser: false, json: false }),
        (vec!["status"], Command::Status { json: false }),
        (vec!["doctor"], Command::Doctor { hosts: vec![], json: false }),
        (vec!["unpair"], Command::Unpair { json: false }),
        (vec!["run"], Command::Run { once: false, parallel: 1, json: false, verbose: false }),
        (vec!["resume", "latest"], Command::Resume { scan_id: word("latest"), json: false }),
        (vec!["repos"], Command::Repos { shape: Default::default(), json: false }),
        (vec!["runners"], Command::Runners { json: false }),
        (vec!["repo", "o/n"], Command::Repo { repo: word("o/n"), json: false }),
        (vec!["scan"], scan(ScanArgs::default())),
        (vec!["scan", "o/n"], scan(ScanArgs { repo: text("o/n"), ..ScanArgs::default() })),
        (vec!["scans"], Command::Scans { repo: None, shape: Default::default(), json: false }),
        (vec!["scan", "show", "abcdef12"], Command::ScanShow { scan_id: word("abcdef12"), json: false }),
        (vec!["trace", "latest"], Command::Trace { scan_id: word("latest"), summary: false, json: false }),
        (vec!["stop", "latest"], Command::Stop { scan_id: word("latest"), json: false }),
        (vec!["archives", "add", "app", "a.zip"], Command::ArchivesAdd { app: word("app"), file: word("a.zip"), json: false }),
        (vec!["archives", "list", "app"], Command::ArchivesList { app: word("app"), json: false }),
        (
            vec!["archives", "remove", "app", "v1"],
            Command::ArchivesRemove { app: word("app"), archive: word("v1"), yes: false, json: false },
        ),
        (vec!["archives", "rename", "app", "name"], Command::ArchivesRename { app: word("app"), name: word("name"), json: false }),
        (vec!["archives", "rename", "app", "name", "--json"], Command::ArchivesRename { app: word("app"), name: word("name"), json: true }),
        (vec!["skill", "install"], Command::SkillInstall { dir: None, json: false }),
        (vec!["work", "list"], Command::WorkList { json: false }),
        (vec!["work", "remove", "abc"], Command::WorkRemove { scan_id: text("abc"), yes: false, json: false }),
        (vec!["report", "latest"], Command::Results(Results::Report { scan: word("latest"), full: false, json: false })),
        (
            vec!["findings"],
            Command::Results(Results::Findings {
                scan: None,
                repo: None,
                severity: None,
                status: None,
                summary: false,
                open: false,
                shape: Default::default(),
                json: false,
            }),
        ),
        (vec!["files", "latest"], Command::Results(Results::Files { scan: word("latest"), json: false })),
        (
            vec!["files", "get", "latest", "report.md"],
            Command::Results(Results::FilesGet { scan: word("latest"), name: word("report.md"), out: None, json: false }),
        ),
        (vec!["diff", "latest"], Command::Results(Results::Diff { scan: word("latest"), json: false })),
        (vec!["verdict", "."], Command::Results(Results::Verdict { repo: word("."), commit: None, json: false })),
        (vec!["comments", "abcdef12"], Command::Comments(Comments::Comments { finding: word("abcdef12"), repo: None, json: false })),
        (
            vec!["comment", "abcdef12", "--message", "hi"],
            Command::Comments(Comments::Comment { finding: word("abcdef12"), repo: None, message: word("hi"), json: false }),
        ),
        (
            vec!["comment", "edit", "c1", "--message", "hi"],
            Command::Comments(Comments::CommentEdit { id: word("c1"), message: word("hi"), json: false }),
        ),
        (vec!["comment", "delete", "c1"], Command::Comments(Comments::CommentDelete { id: word("c1"), yes: false, json: false })),
        (vec!["signals"], Command::Comments(Comments::Signals { repo: None, json: false })),
        (vec!["signals", "dismiss", "s1"], Command::Comments(Comments::SignalsDismiss { id: word("s1"), json: false })),
        (vec!["signals", "settings"], Command::Comments(Comments::SignalsSettings { enabled: None, json: false })),
        (vec!["repos", "add", "o/n"], Command::Manage(Manage::ReposAdd { url: word("o/n"), json: false })),
        (vec!["repos", "remove", "o/n"], Command::Manage(Manage::ReposRemove { repo: word("o/n"), yes: false, json: false })),
        (vec!["repos", "restore", "o/n"], Command::Manage(Manage::ReposRestore { repo: word("o/n"), json: false })),
        (vec!["repos", "move", "o/n", "P"], Command::Manage(Manage::ReposMove { repo: word("o/n"), project: text("P"), json: false })),
        (vec!["branches", "add", "o/n", "dev"], Command::Manage(Manage::BranchesAdd { repo: word("o/n"), name: word("dev"), json: false })),
        (vec!["projects", "list"], Command::Manage(Manage::ProjectsList { json: false })),
        (vec!["projects", "create", "P"], Command::Manage(Manage::ProjectsCreate { name: word("P"), json: false })),
        (
            vec!["projects", "rename", "P", "Q"],
            Command::Manage(Manage::ProjectsRename { project: word("P"), name: word("Q"), json: false }),
        ),
        (vec!["projects", "delete", "P"], Command::Manage(Manage::ProjectsDelete { project: word("P"), yes: false, json: false })),
        (
            vec!["projects", "role", "o/n", "api"],
            Command::Manage(Manage::ProjectsRole { repo: word("o/n"), role: text("api"), json: false }),
        ),
        (vec!["projects", "role", "o/n", "--none"], Command::Manage(Manage::ProjectsRole { repo: word("o/n"), role: None, json: false })),
        (
            vec!["projects", "crosscheck", "P", "--runner", "Laptop"],
            Command::Manage(Manage::ProjectsCrosscheck { project: word("P"), runner: text("Laptop"), json: false }),
        ),
        (
            vec!["triage", "abcdef12", "--status", "fixed"],
            Command::Triage(Triage {
                finding: word("abcdef12"),
                status: word("fixed"),
                reason: None,
                days: None,
                of: None,
                repo: None,
                json: false,
            }),
        ),
        (vec!["usage"], Command::Usage(Usage::Usage { json: false })),
        (vec!["usage", "budget", "set", "50"], Command::Usage(Usage::BudgetSet { usd: Some(50.0), json: false })),
        (vec!["key", "status"], Command::Usage(Usage::KeyStatus { json: false })),
        (vec!["key", "set"], Command::Usage(Usage::KeySet { json: false })),
        (vec!["key", "remove"], Command::Usage(Usage::KeyRemove { yes: false, json: false })),
    ];
    for (args, expected) in cases {
        assert_eq!(command(&args), expected, "{args:?}");
    }
}

#[test]
fn non_command_results_come_back_as_their_own_kind() {
    let cases: Vec<(Vec<&str>, &str)> = vec![
        (vec!["help"], "help"),
        (vec!["help", "scan"], "page scan"),
        (vec!["help", "profiles"], "topic profiles"),
        (vec!["help", "exit-codes"], "topic exit-codes"),
        (vec!["commands"], "commands json=false markdown=false only=None"),
        (vec!["commands", "--json"], "commands json=true markdown=false only=None"),
        (vec!["commands", "--markdown"], "commands json=false markdown=true only=None"),
        (vec!["commands", "scan", "--json"], "commands json=true markdown=false only=Some(\"scan\")"),
        (vec!["completions", "zsh"], "completions zsh"),
        (vec!["completions", "bash"], "completions bash"),
        (vec!["completions", "fish"], "completions fish"),
        (vec!["completions", "powershell"], "completions powershell"),
    ];
    for (args, expected) in cases {
        assert_eq!(shown(&args), expected, "{args:?}");
    }
}

#[test]
fn every_value_flag_takes_both_forms_and_names_what_it_takes_when_missing() {
    let findings = |severity: Option<&str>, status: Option<&str>, scan: Option<&str>, repo: Option<&str>| {
        Command::Results(Results::Findings {
            scan: scan.map(word),
            repo: repo.map(word),
            severity: severity.map(word),
            status: status.map(word),
            summary: false,
            open: false,
            shape: Default::default(),
            json: false,
        })
    };
    let cases: Vec<(Vec<&str>, &str, &str, Command)> = vec![
        (vec!["scan"], "--branch", "dev", scan(ScanArgs { branch: text("dev"), ..ScanArgs::default() })),
        (vec!["scan"], "--profile", "deep", scan(ScanArgs { profile: text("deep"), ..ScanArgs::default() })),
        (vec!["scan"], "--budget", "5", scan(ScanArgs { budget: text("5"), ..ScanArgs::default() })),
        (vec!["scan"], "--runner", "r1", scan(ScanArgs { runner: text("r1"), ..ScanArgs::default() })),
        (vec!["scan"], "--timeout", "30m", scan(ScanArgs { timeout: text("30m"), ..ScanArgs::default() })),
        (vec!["scan"], "--fail-on", "high", scan(ScanArgs { fail_on: text("high"), ..ScanArgs::default() })),
        (vec!["scan"], "--zip", "a.zip", scan(ScanArgs { zip: text("a.zip"), ..ScanArgs::default() })),
        (vec!["scan"], "--app", "app", scan(ScanArgs { app: text("app"), ..ScanArgs::default() })),
        (vec!["scan"], "--fix-check", "abc", scan(ScanArgs { fix_check: text("abc"), ..ScanArgs::default() })),
        (vec!["scan"], "--model", "m", scan(ScanArgs { model: text("m"), ..ScanArgs::default() })),
        (vec!["scan"], "--effort", "high", scan(ScanArgs { effort: text("high"), ..ScanArgs::default() })),
        (vec!["scan"], "--folder", "src", scan(ScanArgs { folders: vec![word("src")], ..ScanArgs::default() })),
        (vec!["run"], "--parallel", "2", Command::Run { once: false, parallel: 2, json: false, verbose: false }),
        (vec!["scans"], "--repo", "o/n", Command::Scans { repo: text("o/n"), shape: Default::default(), json: false }),
        (vec!["skill", "install"], "--dir", "/tmp/x", Command::SkillInstall { dir: text("/tmp/x"), json: false }),
        (vec!["findings"], "--scan", "abc", findings(None, None, Some("abc"), None)),
        (vec!["findings"], "--repo", "o/n", findings(None, None, None, Some("o/n"))),
        (vec!["findings"], "--severity", "high", findings(Some("high"), None, None, None)),
        (vec!["findings"], "--status", "confirmed", findings(None, Some("confirmed"), None, None)),
        (
            vec!["files", "get", "latest", "r.md"],
            "--out",
            "/tmp/r.md",
            Command::Results(Results::FilesGet { scan: word("latest"), name: word("r.md"), out: text("/tmp/r.md"), json: false }),
        ),
        (
            vec!["verdict", "."],
            "--commit",
            "ABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD",
            Command::Results(Results::Verdict { repo: word("."), commit: text("abcdefabcdefabcdefabcdefabcdefabcdefabcd"), json: false }),
        ),
        (
            vec!["comments", "abcdef12"],
            "--repo",
            "o/n",
            Command::Comments(Comments::Comments { finding: word("abcdef12"), repo: text("o/n"), json: false }),
        ),
        (
            vec!["comment", "abcdef12"],
            "--message",
            "hi",
            Command::Comments(Comments::Comment { finding: word("abcdef12"), repo: None, message: word("hi"), json: false }),
        ),
        (
            vec!["comment", "abcdef12", "--message", "hi"],
            "--repo",
            "o/n",
            Command::Comments(Comments::Comment { finding: word("abcdef12"), repo: text("o/n"), message: word("hi"), json: false }),
        ),
        (
            vec!["comment", "edit", "c1"],
            "--message",
            "hi",
            Command::Comments(Comments::CommentEdit { id: word("c1"), message: word("hi"), json: false }),
        ),
        (vec!["signals"], "--repo", "o/n", Command::Comments(Comments::Signals { repo: text("o/n"), json: false })),
        (
            vec!["triage", "abcdef12", "--status", "fixed"],
            "--reason",
            "why",
            Command::Triage(Triage {
                finding: word("abcdef12"),
                status: word("fixed"),
                reason: text("why"),
                days: None,
                of: None,
                repo: None,
                json: false,
            }),
        ),
        (
            vec!["triage", "abcdef12", "--status", "fixed"],
            "--days",
            "30",
            Command::Triage(Triage {
                finding: word("abcdef12"),
                status: word("fixed"),
                reason: None,
                days: Some(30),
                of: None,
                repo: None,
                json: false,
            }),
        ),
        (
            vec!["triage", "abcdef12", "--status", "fixed"],
            "--of",
            "ABCDEF1234",
            Command::Triage(Triage {
                finding: word("abcdef12"),
                status: word("fixed"),
                reason: None,
                days: None,
                of: text("abcdef1234"),
                repo: None,
                json: false,
            }),
        ),
        (
            vec!["triage", "abcdef12", "--status", "fixed"],
            "--repo",
            "o/n",
            Command::Triage(Triage {
                finding: word("abcdef12"),
                status: word("fixed"),
                reason: None,
                days: None,
                of: None,
                repo: text("o/n"),
                json: false,
            }),
        ),
    ];
    let severity = "a severity: critical, high, medium, low or informational";
    let repo = "a repo: a URL, owner/name, gitlab:owner/name, tanstack:owner/name, an ID or `.`";
    let takes = [
        ("--model", "a model"),
        ("--effort", "an effort level"),
        ("--folder", "a folder, written from the repo's root"),
        ("--fix-check", "the ID of the first Scan"),
        ("--fail-on", severity),
        ("--branch", "a branch name"),
        ("--profile", "a profile"),
        ("--budget", "a number of dollars"),
        ("--runner", "a Runner name or ID"),
        ("--zip", "the path of a .zip file"),
        ("--app", "an upload app's name or ID"),
        ("--timeout", "a time such as 90, 30m or 2h"),
        ("--repo", repo),
        ("--dir", "a folder path"),
        ("--parallel", "a number from 1 to 3"),
        ("--out", "a file path"),
        ("--severity", severity),
        ("--status", "a status"),
        ("--scan", "a Scan ID"),
        ("--commit", "a full commit: 40 hex digits (64 for an upload)"),
        ("--message", "the comment text"),
        ("--days", "a whole number of days from 1 to 90"),
        ("--of", "the fingerprint of the finding that is kept"),
        ("--reason", "the reason for the decision"),
    ];
    for (words, flag, value, expected) in cases {
        let spaced: Vec<&str> = words.iter().copied().chain([flag, value]).collect();
        let joined = format!("{flag}={value}");
        let equals: Vec<&str> = words.iter().copied().chain([joined.as_str()]).collect();
        let missing: Vec<&str> = words.iter().copied().chain([flag]).collect();
        let (_, about) = takes.iter().find(|(name, _)| *name == flag).expect(flag);
        assert_eq!(command(&spaced), expected, "{spaced:?}");
        assert_eq!(command(&equals), expected, "{equals:?}");
        assert_eq!(usage(&missing), format!("`{flag}` takes {about}"), "{missing:?}");
    }
}

#[test]
fn a_value_flag_without_a_usable_value_is_refused_naming_the_flag() {
    let cases: Vec<(Vec<&str>, &str)> = vec![
        (vec!["scan", "--branch", "--json"], "`--branch` takes a branch name"),
        (vec!["scan", "--branch", ""], "`--branch` takes a branch name"),
        (vec!["scan", "--branch="], "`--branch` takes a branch name"),
        (vec!["scan", "--branch=--json"], "`--branch` takes a branch name"),
        (
            vec!["scans", "--repo", "--json"],
            "`--repo` takes a repo: a URL, owner/name, gitlab:owner/name, tanstack:owner/name, an ID or `.`",
        ),
        (vec!["scans", "--repo="], "`--repo` takes a repo: a URL, owner/name, gitlab:owner/name, tanstack:owner/name, an ID or `.`"),
        (vec!["skill", "install", "--dir", ""], "`--dir` takes a folder path"),
        (vec!["skill", "install", "--dir="], "`--dir` takes a folder path"),
        (vec!["skill", "install", "--dir", "--json"], "`--dir` takes a folder path"),
        (vec!["run", "--parallel", "--json"], "`--parallel` takes a number from 1 to 3"),
        (vec!["findings", "--severity", "--json"], "`--severity` takes a severity: critical, high, medium, low or informational"),
        (vec!["findings", "--severity", ""], "`--severity` takes a severity: critical, high, medium, low or informational"),
        (vec!["findings", "--severity="], "`--severity` takes a severity: critical, high, medium, low or informational"),
        (vec!["comment", "abcdef12", "-m"], "`--message` takes the comment text"),
    ];
    for (args, expected) in cases {
        assert_eq!(usage(&args), expected, "{args:?}");
    }
}

#[test]
fn parallel_takes_only_one_to_three() {
    for bad in ["0", "4", "10", "-1", "two", "", "1.5"] {
        let expected = "`--parallel` takes a number from 1 to 3";
        assert_eq!(usage(&["run", "--parallel", bad]), expected, "--parallel {bad:?}");
        assert_eq!(usage(&["run", &format!("--parallel={bad}")]), expected, "--parallel={bad}");
    }
    for good in [1usize, 2, 3] {
        let expected = Command::Run { once: false, parallel: good, json: false, verbose: false };
        assert_eq!(command(&["run", "--parallel", &good.to_string()]), expected);
        assert_eq!(command(&["run", &format!("--parallel={good}")]), expected);
    }
}

#[test]
fn a_repeated_folder_collects_every_value() {
    let expected = scan(ScanArgs { folders: vec![word("a"), word("b"), word("c")], ..ScanArgs::default() });
    assert_eq!(command(&["scan", "--folder", "a", "--folder=b", "--folder", "c"]), expected);
}

#[test]
fn switches_and_the_short_yes() {
    let cases: Vec<(Vec<&str>, Command)> = vec![
        (vec!["pair", "C", "--yes"], Command::Pair { code: word("C"), yes: true, print_token: false, json: false }),
        (vec!["pair", "C", "-y"], Command::Pair { code: word("C"), yes: true, print_token: false, json: false }),
        (vec!["pair", "C", "--print-token", "--json"], Command::Pair { code: word("C"), yes: false, print_token: true, json: true }),
        (vec!["status", "--json"], Command::Status { json: true }),
        (vec!["login", "--no-browser"], Command::Login { no_browser: true, json: false }),
        (vec!["run", "--once", "--json"], Command::Run { once: true, parallel: 1, json: true, verbose: false }),
        (vec!["run", "--verbose"], Command::Run { once: false, parallel: 1, json: false, verbose: true }),
        (vec!["trace", "latest", "--summary"], Command::Trace { scan_id: word("latest"), summary: true, json: false }),
        (vec!["scan", "-y"], scan(ScanArgs { yes: true, ..ScanArgs::default() })),
        (
            vec!["scan", "o/n", "--require-pushed", "--run", "--wait", "--yes", "--json"],
            scan(ScanArgs { repo: text("o/n"), require_pushed: true, run: true, wait: true, yes: true, json: true, ..ScanArgs::default() }),
        ),
        (
            vec!["archives", "remove", "a", "v1", "-y"],
            Command::ArchivesRemove { app: word("a"), archive: word("v1"), yes: true, json: false },
        ),
        (vec!["work", "remove", "abc", "-y"], Command::WorkRemove { scan_id: text("abc"), yes: true, json: false }),
        (vec!["work", "remove", "--all", "--yes"], Command::WorkRemove { scan_id: None, yes: true, json: false }),
        (vec!["repos", "remove", "o/n", "-y"], Command::Manage(Manage::ReposRemove { repo: word("o/n"), yes: true, json: false })),
        (vec!["projects", "delete", "P", "-y"], Command::Manage(Manage::ProjectsDelete { project: word("P"), yes: true, json: false })),
        (vec!["repos", "move", "o/n", "--none"], Command::Manage(Manage::ReposMove { repo: word("o/n"), project: None, json: false })),
        (vec!["comment", "delete", "c1", "-y"], Command::Comments(Comments::CommentDelete { id: word("c1"), yes: true, json: false })),
        (vec!["key", "remove", "-y"], Command::Usage(Usage::KeyRemove { yes: true, json: false })),
        (vec!["key", "remove", "--yes", "--json"], Command::Usage(Usage::KeyRemove { yes: true, json: true })),
        (vec!["signals", "settings", "--on"], Command::Comments(Comments::SignalsSettings { enabled: Some(true), json: false })),
        (vec!["signals", "settings", "--off"], Command::Comments(Comments::SignalsSettings { enabled: Some(false), json: false })),
        (vec!["report", "latest", "--full"], Command::Results(Results::Report { scan: word("latest"), full: true, json: false })),
        (
            vec!["findings", "--open"],
            Command::Results(Results::Findings {
                scan: None,
                repo: None,
                severity: None,
                status: None,
                summary: false,
                open: true,
                shape: Default::default(),
                json: false,
            }),
        ),
        (
            vec!["comment", "abcdef12", "-m", "hi"],
            Command::Comments(Comments::Comment { finding: word("abcdef12"), repo: None, message: word("hi"), json: false }),
        ),
    ];
    for (args, expected) in cases {
        assert_eq!(command(&args), expected, "{args:?}");
    }
}

#[test]
fn a_flag_the_command_does_not_take_is_refused() {
    let cases: Vec<(Vec<&str>, &str)> = vec![
        (vec!["status", "--branch"], "`status` does not take `--branch`"),
        (vec!["status", "--nope"], "`status` does not take `--nope`"),
        (vec!["status", "-y"], "`status` does not take `-y`"),
        (vec!["status", "--yes"], "`status` does not take `--yes`"),
        (vec!["scan", "--parallel", "2"], "`scan` does not take `--parallel`"),
        (vec!["scan", "--dir", "x"], "`scan` does not take `--dir`. Did you mean `--zip`?"),
        (vec!["pair", "C", "--wait"], "`pair` does not take `--wait`"),
        (vec!["scans", "--branch", "x"], "`scans` does not take `--branch`"),
        (vec!["report", "latest", "--nope"], "`report` does not take `--nope`"),
        (vec!["findings", "--nope"], "`findings` does not take `--nope`. Did you mean `--open`?"),
        (vec!["triage", "abcdef12", "--nope"], "`triage` does not take `--nope`"),
        (vec!["repos", "add", "o/n", "--nope"], "`repos add` does not take `--nope`"),
        (vec!["projects", "list", "-y"], "`projects list` does not take `-y`"),
        (vec!["scan", "show", "a", "--nope"], "`scan show` does not take `--nope`"),
        (vec!["work", "list", "--nope"], "`work list` does not take `--nope`"),
        (vec!["work", "remove", "a", "--nope"], "`work remove` does not take `--nope`"),
        (vec!["archives", "list", "a", "--nope"], "`archives list` does not take `--nope`"),
        (vec!["archives", "add", "a", "b", "--nope"], "`archives add` does not take `--nope`"),
        (vec!["comment", "edit", "c", "--nope"], "`comment edit` does not take `--nope`"),
        (vec!["signals", "settings", "--nope"], "`signals settings` does not take `--nope`"),
        (vec!["usage", "budget", "set", "1", "--nope"], "`usage budget set` does not take `--nope`"),
        (vec!["key", "status", "--nope"], "`key status` does not take `--nope`"),
        (vec!["usage", "--nope"], "`usage` does not take `--nope`"),
        (vec!["key", "set", "--nope"], "`key set` does not take `--nope`"),
        (vec!["help", "--nope"], "`help` does not take `--nope`"),
        (vec!["completions", "zsh", "--nope"], "`completions` does not take `--nope`"),
        (vec!["commands", "--nope"], "`commands` does not take `--nope`"),
        (vec!["doctor", "--nope"], "`doctor` does not take `--nope`"),
    ];
    for (args, expected) in cases {
        assert_eq!(usage(&args), expected, "{args:?}");
    }
}

#[test]
fn the_global_no_input_flag_is_accepted_everywhere_and_changes_nothing() {
    for (args, expected) in [
        (vec!["status", "--no-input"], Command::Status { json: false }),
        (vec!["scan", "--no-input"], scan(ScanArgs::default())),
        (vec!["key", "status", "--no-input"], Command::Usage(Usage::KeyStatus { json: false })),
        (vec!["repos", "add", "o/n", "--no-input"], Command::Manage(Manage::ReposAdd { url: word("o/n"), json: false })),
        (
            vec!["findings", "--no-input"],
            Command::Results(Results::Findings {
                scan: None,
                repo: None,
                severity: None,
                status: None,
                summary: false,
                open: false,
                shape: Default::default(),
                json: false,
            }),
        ),
    ] {
        assert_eq!(command(&args), expected, "{args:?}");
    }
}

#[test]
fn an_unknown_command_gets_a_suggestion_within_two_edits() {
    let cases: Vec<(Vec<&str>, &str)> = vec![
        (vec!["scna"], "unknown command `scna`. Did you mean `elise scan`?"),
        (vec!["stats"], "unknown command `stats`. Did you mean `elise status`?"),
        (vec!["Scan"], "unknown command `Scan`. Did you mean `elise scan`?"),
        (vec!["doctr"], "unknown command `doctr`. Did you mean `elise doctor`?"),
        (vec!["repoz"], "unknown command `repoz`. Did you mean `elise repo`?"),
        (vec!["scan-sho"], "unknown command `scan-sho`. Did you mean `elise scan show`?"),
        (vec!["xyzzy"], "unknown command `xyzzy`"),
        (vec!["nothing-close-at-all"], "unknown command `nothing-close-at-all`"),
        (vec!["--json", "status"], "unknown command `--json`"),
        (vec![""], "unknown command ``"),
    ];
    for (args, expected) in cases {
        assert_eq!(usage(&args), expected, "{args:?}");
    }
}

#[test]
fn no_command_is_a_usage_error() {
    assert_eq!(usage(&[]), "no command given");
}

#[test]
fn a_missing_positional_names_what_the_command_needs() {
    let cases: Vec<(Vec<&str>, &str)> = vec![
        (vec!["pair"], "`pair` needs the pairing code from Elise"),
        (vec!["resume"], "`resume` needs a Scan: a full ID, a prefix of 8 or more characters, or `latest`"),
        (vec!["repo"], "`repo` needs a repo: a URL, owner/name, gitlab:owner/name, tanstack:owner/name, an ID or `.`"),
        (vec!["scan", "show"], "`scan show` needs a Scan: a full ID, a prefix of 8 or more characters, or `latest`"),
        (vec!["trace"], "`trace` needs a Scan: a full ID, a prefix of 8 or more characters, or `latest`"),
        (vec!["stop"], "`stop` needs a Scan: a full ID, a prefix of 8 or more characters, or `latest`"),
        (vec!["archives", "add"], "`archives add` needs an upload app and a .zip file: `elise archives add <app> <file>`"),
        (vec!["archives", "add", "app"], "`archives add` needs an upload app and a .zip file: `elise archives add <app> <file>`"),
        (vec!["archives", "list"], "`archives list` needs an upload app: a name or an ID"),
        (vec!["archives", "remove", "app"], "`archives remove` needs an upload app and a zip: `elise archives remove <app> <label or ID>`"),
        (vec!["archives", "rename"], "`archives rename` needs an upload app and its new name: `elise archives rename <app> <name>`"),
        (vec!["archives", "rename", "app"], "`archives rename` needs an upload app and its new name: `elise archives rename <app> <name>`"),
        (vec!["work", "remove"], "`work remove` needs one Scan ID, or `--all`: `elise work remove <scan-id>`"),
        (vec!["work", "remove", "abc", "--all"], "`work remove` needs one Scan ID, or `--all`: `elise work remove <scan-id>`"),
        (vec!["comment", "edit", "c"], "`comment edit` needs `--message <text>`"),
        (vec!["completions"], "`completions` needs a shell: zsh, bash, fish"),
        (vec!["skill"], "`skill` needs a subcommand: `elise skill install`"),
        (vec!["skill", "remove"], "unknown `skill` subcommand `remove`. Use `elise skill install`"),
        (vec!["report"], "`report` needs a Scan: a Scan ID, a prefix of 8 or more characters, or `latest`"),
        (vec!["files"], "`files` needs a Scan: a Scan ID, a prefix of 8 or more characters, or `latest`"),
        (vec!["files", "get"], "`files get` needs a Scan and a file name: `elise files get <scan-id> <name>`"),
        (vec!["files", "get", "latest"], "`files get` needs a Scan and a file name: `elise files get <scan-id> <name>`"),
        (vec!["diff"], "`diff` needs a Scan: a Scan ID, a prefix of 8 or more characters, or `latest`"),
        (vec!["verdict"], "`verdict` needs a repo: a URL, owner/name, gitlab:owner/name, tanstack:owner/name, an ID or `.`"),
        (vec!["comments"], "`comments` needs a finding: its fingerprint, or a prefix of 8 or more characters"),
        (vec!["comment"], "`comment` needs a finding: its fingerprint, or a prefix of 8 or more characters"),
        (vec!["comment", "abcdef12"], "`comment` needs `--message <text>`"),
        (vec!["comment", "abcdef12", "--message", "  "], "`--message` takes text, not blanks"),
        (vec!["comment", "edit"], "`comment edit` needs a comment ID: `elise comments <finding>` prints them"),
        (vec!["comment", "edit", "c1"], "`comment edit` needs `--message <text>`"),
        (vec!["comment", "delete"], "`comment delete` needs a comment ID: `elise comments <finding>` prints them"),
        (vec!["signals", "dismiss"], "`signals dismiss` needs a Signal ID: `elise signals` prints them"),
        (vec!["signals", "settings", "--on", "--off"], "`signals settings` takes `--on` or `--off`, not both"),
        (vec!["repos", "add"], "`repos add` needs one repo address: `elise repos add <url>`"),
        (vec!["repos", "remove"], "`repos remove` needs one repo: `elise repos remove <repo>`"),
        (vec!["repos", "restore"], "`repos restore` needs one removed repo: `elise repos restore <repo>`"),
        (
            vec!["repos", "move", "o/n"],
            "`repos move` needs a repo and a Project, or a repo and `--none`: `elise repos move <repo> <project>`",
        ),
        (
            vec!["repos", "move", "o/n", "P", "--none"],
            "`repos move` needs a repo and a Project, or a repo and `--none`: `elise repos move <repo> <project>`",
        ),
        (vec!["branches", "add", "o/n"], "`branches add` needs a repo and a branch name: `elise branches add <repo> <name>`"),
        (vec!["projects", "create"], "`projects create` needs a name: `elise projects create <name>`"),
        (vec!["projects", "rename", "P"], "`projects rename` needs a Project and a new name: `elise projects rename <project> <name>`"),
        (vec!["projects", "delete"], "`projects delete` needs one Project: `elise projects delete <project>`"),
        (
            vec!["projects", "role", "o/n"],
            "`projects role` needs a repo and a role, or a repo and `--none`: `elise projects role <repo> <role>`",
        ),
        (vec!["projects", "crosscheck"], "`projects crosscheck` needs one Project: `elise projects crosscheck <project>`"),
        (vec!["usage", "budget", "set"], "`usage budget set` needs an amount in dollars, or `default`"),
        (vec!["commands", "scan"], "`commands <name>` needs `--json`; `elise <command> --help` prints the page"),
        (vec!["commands", "nope", "--json"], "no command `nope`. Run `elise commands` for the list"),
        (vec!["commands", "--json", "--markdown"], "`commands` takes `--json` or `--markdown`, not both"),
        (vec!["help", "nope"], "no help for `nope`. Run `elise help` for the commands and topics"),
    ];
    for (args, expected) in cases {
        assert_eq!(usage(&args), expected, "{args:?}");
    }
}

#[test]
fn extra_positional_arguments_are_refused() {
    let cases: Vec<(Vec<&str>, &str)> = vec![
        (vec!["status", "x"], "too many arguments for `status`"),
        (vec!["login", "x"], "too many arguments for `login`"),
        (vec!["unpair", "x"], "too many arguments for `unpair`"),
        (vec!["run", "x"], "too many arguments for `run`"),
        (vec!["pair", "a", "b"], "too many arguments for `pair`"),
        (vec!["resume", "a", "b"], "too many arguments for `resume`"),
        (vec!["runners", "x"], "too many arguments for `runners`"),
        (vec!["repo", "a", "b"], "too many arguments for `repo`"),
        (vec!["scan", "a", "b"], "too many arguments for `scan`"),
        (vec!["scans", "x"], "too many arguments for `scans`"),
        (vec!["trace", "a", "b"], "too many arguments for `trace`"),
        (vec!["stop", "a", "b"], "too many arguments for `stop`"),
        (vec!["completions", "zsh", "x"], "too many arguments for `completions`"),
        (vec!["skill", "install", "x"], "too many arguments for `skill`"),
        (vec!["help", "a", "b"], "too many arguments for `help`"),
        (vec!["commands", "a", "b"], "too many arguments for `commands`"),
        (vec!["report", "a", "b"], "too many arguments for `report`"),
        (vec!["findings", "x"], "too many arguments for `findings`"),
        (vec!["diff", "a", "b"], "too many arguments for `diff`"),
        (vec!["verdict", "a", "b"], "too many arguments for `verdict`"),
        (vec!["comments", "a", "b"], "too many arguments for `comments`"),
        (vec!["key", "status", "x"], "too many arguments for `key status`"),
        (vec!["key", "remove", "x"], "too many arguments for `key remove`"),
        (vec!["repos", "add", "a", "b"], "`repos add` needs one repo address: `elise repos add <url>`"),
        (vec!["projects", "list", "x"], "too many arguments for `projects list`"),
        (vec!["work", "list", "x"], "too many arguments for `work list`"),
        (vec!["scan", "show", "a", "b"], "too many arguments for `scan show`"),
        (vec!["comment", "edit", "a", "b"], "too many arguments for `comment edit`"),
        (vec!["usage", "budget", "set", "1", "2"], "too many arguments for `usage budget set`"),
        (vec!["archives", "rename", "app", "name", "x"], "too many arguments for `archives rename`"),
    ];
    for (args, expected) in cases {
        assert_eq!(usage(&args), expected, "{args:?}");
    }
}

#[test]
fn a_command_that_needs_a_subcommand_lists_them() {
    let cases: Vec<(Vec<&str>, &str)> = vec![
        (vec!["archives"], "`archives` needs a subcommand: `elise archives add`, `elise archives list`, `elise archives remove` or `elise archives rename`"),
        (vec!["archives", "nope"], "`archives` needs a subcommand: `elise archives add`, `elise archives list`, `elise archives remove` or `elise archives rename`"),
        (vec!["archives", "--json"], "`archives` needs a subcommand: `elise archives add`, `elise archives list`, `elise archives remove` or `elise archives rename`"),
        (vec!["branches"], "`branches` needs a subcommand: `elise branches add <repo> <name>`"),
        (vec!["branches", "nope"], "`branches` needs a subcommand: `elise branches add <repo> <name>`"),
        (vec!["projects"], "`projects` needs a subcommand: `elise projects list`, `elise projects create`, `elise projects rename`, `elise projects delete`, `elise projects role` or `elise projects crosscheck`"),
        (vec!["work"], "`work` needs a subcommand: `elise work list` or `elise work remove`"),
        (vec!["work", "nope"], "`work` needs a subcommand: `elise work list` or `elise work remove`"),
        (vec!["key"], "`key` needs a subcommand: `elise key status`, `elise key set` or `elise key remove`"),
        (vec!["key", "nope"], "`key` needs a subcommand: `elise key status`, `elise key set` or `elise key remove`"),
        (vec!["usage", "budget"], "`usage budget` needs a subcommand: `elise usage budget set <usd|default>`"),
        (vec!["usage", "budget", "--json"], "`usage budget` needs a subcommand: `elise usage budget set <usd|default>`"),
        (vec!["usage", "budget", "nope"], "`usage budget` needs a subcommand: `elise usage budget set <usd|default>`"),
        (vec!["repos", "nope"], "`repos` needs a subcommand: `elise repos add`, `elise repos remove`, `elise repos restore` or `elise repos move`"),
        (vec!["signals", "nope"], "`signals` needs a subcommand: `elise signals dismiss` or `elise signals settings`"),
        (vec!["usage", "nope"], "`usage` needs a subcommand: `elise usage budget set <usd|default>`"),
    ];
    for (args, expected) in cases {
        assert_eq!(usage(&args), expected, "{args:?}");
    }
}

#[test]
fn help_anywhere_shows_the_commands_page() {
    let cases: Vec<(Vec<&str>, &str)> = vec![
        (vec!["--help"], "help"),
        (vec!["-h"], "help"),
        (vec!["status", "--help"], "page status"),
        (vec!["status", "-h"], "page status"),
        (vec!["--help", "status"], "page status"),
        (vec!["scan", "o/n", "--wait", "-h"], "page scan"),
        (vec!["status", "--nope", "--help"], "page status"),
        (vec!["pair", "--help"], "page pair"),
        (vec!["scan", "show", "--help"], "page scan-show"),
        (vec!["archives", "add", "--help"], "page archives-add"),
        (vec!["archives", "rename", "--help"], "page archives-rename"),
        (vec!["work", "remove", "--help"], "page work-remove"),
        (vec!["comment", "edit", "--help"], "page comment-edit"),
        (vec!["signals", "dismiss", "-h"], "page signals-dismiss"),
        (vec!["usage", "budget", "set", "--help"], "page usage-budget-set"),
        (vec!["key", "set", "--help"], "page key-set"),
        (vec!["repos", "--help"], "page repos"),
        (vec!["repos", "add", "--help"], "page repos-add"),
        (vec!["projects", "delete", "-h"], "page projects-delete"),
        (vec!["nope", "--help"], "help"),
        (vec!["--version", "--help"], "help"),
        (vec!["archives", "--help"], "help"),
        (vec!["projects", "--help"], "help"),
        (vec!["work", "--help"], "help"),
        (vec!["key", "--help"], "help"),
    ];
    for (args, expected) in cases {
        assert_eq!(shown(&args), expected, "{args:?}");
    }
}

#[test]
fn version_only_counts_before_the_command() {
    for (args, expected) in [
        (vec!["--version"], "version"),
        (vec!["-V"], "version"),
        (vec!["--json", "--version"], "version"),
        (vec!["-V", "status"], "version"),
        (vec!["status", "--version"], "usage: `status` does not take `--version`"),
        (vec!["status", "-V"], "usage: `status` does not take `-V`"),
    ] {
        assert_eq!(shown(&args), expected, "{args:?}");
    }
}

#[test]
fn doctor_lower_cases_its_hosts() {
    assert_eq!(
        command(&["doctor", "GitHub.com", "Example.ORG", "--json"]),
        Command::Doctor { hosts: vec![word("github.com"), word("example.org")], json: true },
    );
}

#[test]
fn a_finding_is_named_by_hex_and_triage_checks_its_values() {
    let cases: Vec<(Vec<&str>, &str)> = vec![
        (vec!["triage"], "`--status` is needed and takes one of: fixed, false-positive, accepted-risk, duplicate"),
        (
            vec!["triage", "abcdef12", "--status", "nope"],
            "`--status` is needed and takes one of: fixed, false-positive, accepted-risk, duplicate",
        ),
        (
            vec!["triage", "--status", "fixed"],
            "`triage` needs one finding: the fingerprint, or a prefix of 8 or more characters (`elise findings --json`)",
        ),
        (
            vec!["triage", "abcdef12", "extra", "--status", "fixed"],
            "`triage` needs one finding: the fingerprint, or a prefix of 8 or more characters (`elise findings --json`)",
        ),
        (
            vec!["triage", "abc", "--status", "fixed"],
            "a finding is named by its fingerprint: 8 to 64 hex characters (`elise findings --json`)",
        ),
        (
            vec!["triage", "abcdef1g", "--status", "fixed"],
            "a finding is named by its fingerprint: 8 to 64 hex characters (`elise findings --json`)",
        ),
        (
            vec!["triage", "abcdef12", "--status", "fixed", "--of", "zz"],
            "a finding is named by its fingerprint: 8 to 64 hex characters (`elise findings --json`)",
        ),
        (vec!["triage", "abcdef12", "--status", "fixed", "--days", "0"], "`--days` takes a whole number of days from 1 to 90"),
        (vec!["triage", "abcdef12", "--status", "fixed", "--days", "91"], "`--days` takes a whole number of days from 1 to 90"),
        (vec!["triage", "abcdef12", "--status", "fixed", "--days", "x"], "`--days` takes a whole number of days from 1 to 90"),
    ];
    for (args, expected) in cases {
        assert_eq!(usage(&args), expected, "{args:?}");
    }
    for (status, stored) in
        [("fixed", "fixed"), ("false-positive", "false_positive"), ("accepted-risk", "accepted_risk"), ("duplicate", "duplicate")]
    {
        let Command::Triage(request) = command(&["triage", "ABCDEF12", "--status", status]) else { panic!("{status}") };
        assert_eq!((request.finding.as_str(), request.status.as_str()), ("abcdef12", stored), "{status}");
    }
}

#[test]
fn result_flags_check_their_values() {
    let cases: Vec<(Vec<&str>, &str)> = vec![
        (vec!["findings", "--severity", "urgent"], "`--severity` takes one of: critical, high, medium, low, informational"),
        (vec!["findings", "--status", "open"], "`--status` takes one of: confirmed, needs_validation"),
        (
            vec!["findings", "--open", "--scan", "abc"],
            "`--open` does not go with `--scan`: open is counted over all Scans of the default branch, and one Scan's Findings are not the Repo's open count",
        ),
        (vec!["verdict", ".", "--commit", "abc"], "`--commit` takes a full commit: 40 hex digits (64 for an upload)"),
        (vec!["verdict", ".", "--commit", "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz"], "`--commit` takes a full commit: 40 hex digits (64 for an upload)"),
    ];
    for (args, expected) in &cases {
        assert_eq!(usage(args), *expected, "{args:?}");
    }
    for name in ["../x", "a/b", "a\\b", ".hidden"] {
        assert_eq!(usage(&["files", "get", "a", name]), format!("`{name}` is not a file name: `elise files <scan-id>` lists them"),);
    }
}

#[test]
fn a_budget_amount_is_a_positional_even_when_it_looks_like_a_flag() {
    assert_eq!(command(&["usage", "budget", "set", "default"]), Command::Usage(Usage::BudgetSet { usd: None, json: false }));
    assert_eq!(command(&["usage", "budget", "set", "$12.50", "--json"]), Command::Usage(Usage::BudgetSet { usd: Some(12.5), json: true }));
    assert_eq!(
        usage(&["usage", "budget", "set", "-5"]),
        "`usage budget set` takes a dollar amount from 0 with at most two decimals, or `default` for the platform default",
    );
}

#[test]
fn key_set_never_takes_an_argument() {
    assert_eq!(
        usage(&["key", "set", "sk-secret"]),
        "`key set` takes no argument: the key is read from standard input or ELISE_ANTHROPIC_KEY, never from the command line",
    );
}

#[test]
fn a_scan_word_that_is_not_a_subcommand_is_a_repo() {
    assert_eq!(command(&["scan", "sho"]), scan(ScanArgs { repo: text("sho"), ..ScanArgs::default() }));
}

#[test]
fn scan_flags_and_repo_can_come_in_any_order() {
    let expected = scan(ScanArgs {
        repo: text("o/n"),
        branch: text("dev"),
        profile: text("deep"),
        folders: vec![word("a")],
        wait: true,
        timeout: text("30m"),
        fail_on: text("high"),
        ..ScanArgs::default()
    });
    assert_eq!(
        command(&["scan", "--wait", "--branch=dev", "o/n", "--profile", "deep", "--folder", "a", "--timeout=30m", "--fail-on", "high"]),
        expected,
    );
}

#[test]
fn the_same_flag_given_twice_is_won_by_the_last_in_every_command() {
    assert_eq!(command(&["scan", "--branch", "a", "--branch", "b"]), scan(ScanArgs { branch: text("b"), ..ScanArgs::default() }));
    assert_eq!(
        command(&["scans", "--repo", "a", "--repo", "b"]),
        Command::Scans { repo: text("b"), shape: Default::default(), json: false }
    );
    assert_eq!(
        command(&["run", "--parallel", "1", "--parallel", "2"]),
        Command::Run { once: false, parallel: 2, json: false, verbose: false }
    );
    assert_eq!(
        command(&["findings", "--severity", "low", "--severity", "high"]),
        Command::Results(Results::Findings {
            scan: None,
            repo: None,
            severity: text("high"),
            status: None,
            summary: false,
            open: false,
            shape: Default::default(),
            json: false,
        }),
    );
    assert_eq!(
        command(&["comment", "abcdef12", "--message", "one", "--message", "two"]),
        Command::Comments(Comments::Comment { finding: word("abcdef12"), repo: None, message: word("two"), json: false }),
    );
}

#[test]
fn a_value_that_starts_with_two_dashes_is_refused_in_both_forms_in_every_command() {
    assert_eq!(usage(&["scan", "--branch=--x"]), "`--branch` takes a branch name");
    assert_eq!(
        usage(&["findings", "--repo", "--x"]),
        "`--repo` takes a repo: a URL, owner/name, gitlab:owner/name, tanstack:owner/name, an ID or `.`"
    );
    assert_eq!(
        usage(&["findings", "--repo=--x"]),
        "`--repo` takes a repo: a URL, owner/name, gitlab:owner/name, tanstack:owner/name, an ID or `.`"
    );
    assert_eq!(usage(&["comment", "abcdef12", "--message=--x"]), "`--message` takes the comment text");
    assert_eq!(command(&["scan", "--branch", "-x"]), scan(ScanArgs { branch: text("-x"), ..ScanArgs::default() }));
}

#[test]
fn a_switch_with_an_equals_sign_is_refused_in_every_command() {
    assert_eq!(usage(&["report", "latest", "--full=no"]), "`report` does not take `--full=no`");
    assert_eq!(usage(&["usage", "--json=0"]), "`usage` does not take `--json=0`");
    assert_eq!(usage(&["key", "remove", "--yes=no"]), "`key remove` does not take `--yes=no`");
    assert_eq!(usage(&["status", "--json=0"]), "`status` does not take `--json=0`");
    assert_eq!(usage(&["scan", "--wait=0"]), "`scan` does not take `--wait=0`");
    assert_eq!(usage(&["repos", "add", "o/n", "--json=0"]), "`repos add` does not take `--json=0`");
}

#[test]
fn the_short_yes_with_an_equals_sign_is_refused_in_every_command() {
    assert_eq!(usage(&["key", "remove", "-y=1"]), "`key remove` does not take `-y=1`");
    assert_eq!(usage(&["pair", "C", "-y=1"]), "`pair` does not take `-y=1`");
    assert_eq!(usage(&["repos", "remove", "o/n", "-y=1"]), "`repos remove` does not take `-y=1`");
    assert_eq!(usage(&["comment", "delete", "c1", "-y=1"]), "`comment delete` does not take `-y=1`");
}

#[test]
fn the_hidden_hyphenated_names_stay_for_scripts_and_are_suggested() {
    assert_eq!(command(&["scan-show", "abc"]), Command::ScanShow { scan_id: word("abc"), json: false });
    assert_eq!(command(&["work-list"]), Command::WorkList { json: false });
    assert_eq!(command(&["archives-list", "app"]), Command::ArchivesList { app: word("app"), json: false });
    assert_eq!(command(&["comment-delete", "c1"]), Command::Comments(Comments::CommentDelete { id: word("c1"), yes: false, json: false }));
    assert_eq!(command(&["repos-add", "o/n"]), Command::Manage(Manage::ReposAdd { url: word("o/n"), json: false }));
    assert_eq!(command(&["key-status"]), Command::Usage(Usage::KeyStatus { json: false }));
}

#[test]
fn scan_values_are_checked_when_the_scan_starts_to_keep_their_own_error_codes() {
    assert_eq!(command(&["scan", "--fail-on", "bogus"]), scan(ScanArgs { fail_on: text("bogus"), ..ScanArgs::default() }));
    assert_eq!(
        command(&["scan", "--profile", "bogus", "--budget", "abc"]),
        scan(ScanArgs { profile: text("bogus"), budget: text("abc"), ..ScanArgs::default() })
    );
    assert_eq!(usage(&["findings", "--severity", "bogus"]), "`--severity` takes one of: critical, high, medium, low, informational");
}

#[test]
fn every_takes_text_names_a_value_flag_of_the_table_and_every_value_flag_has_one() {
    let table_flags: Vec<&str> =
        table::COMMANDS.iter().flat_map(table::parsed_flags).filter(|flag| flag.value.is_some()).map(|flag| flag.name).collect();
    for (name, _) in line::TAKES {
        assert!(table_flags.contains(&name), "{name} is described but no command takes it");
    }
    for name in table_flags {
        assert!(line::TAKES.iter().any(|(known, _)| *known == name), "{name} takes a value but has no text");
    }
}

#[test]
fn the_commands_with_special_words_are_in_the_table() {
    let named = |words| table::COMMANDS.iter().filter(|spec| spec.words == words).map(|spec| spec.name).collect::<Vec<_>>();
    assert_eq!(named(Words::Amounts), ["usage-budget-set"]);
    assert_eq!(named(Words::Secret), ["key-set"]);
}

#[test]
fn a_group_word_after_the_command_names_the_subcommands_for_repos_as_for_branches() {
    assert_eq!(
        usage(&["repos", "nope"]),
        "`repos` needs a subcommand: `elise repos add`, `elise repos remove`, `elise repos restore` or `elise repos move`"
    );
    assert_eq!(usage(&["branches", "nope"]), "`branches` needs a subcommand: `elise branches add <repo> <name>`");
    assert_eq!(usage(&["scans", "nope"]), "too many arguments for `scans`");
}

#[test]
fn a_flag_before_the_command_is_an_unknown_command() {
    assert_eq!(usage(&["--json", "status"]), "unknown command `--json`");
    assert_eq!(usage(&["--no-input", "status"]), "unknown command `--no-input`");
}

#[test]
fn core_commands_report_the_first_bad_argument_from_the_left() {
    assert_eq!(usage(&["scan", "--bogus", "--branch"]), "`scan` does not take `--bogus`");
    assert_eq!(usage(&["scans", "--bogus", "--repo"]), "`scans` does not take `--bogus`");
    assert_eq!(usage(&["scan", "--branch", "--bogus"]), "`--branch` takes a branch name");
}

#[test]
fn the_results_commands_report_the_first_bad_argument_from_the_left() {
    assert_eq!(usage(&["findings", "--bogus", "--severity"]), "`findings` does not take `--bogus`");
    assert_eq!(
        usage(&["findings", "--severity", "--bogus"]),
        "`--severity` takes a severity: critical, high, medium, low or informational"
    );
}

#[test]
fn a_help_flag_given_as_a_flags_value_is_a_missing_value_and_help_elsewhere_still_wins() {
    assert_eq!(usage(&["scan", "--branch", "-h"]), "`--branch` takes a branch name");
    assert_eq!(usage(&["scan", "--branch", "--help"]), "`--branch` takes a branch name");
    assert_eq!(usage(&["findings", "--severity", "--help"]), "`--severity` takes a severity: critical, high, medium, low or informational");
    assert_eq!(usage(&["findings", "--severity", "-h"]), "`--severity` takes a severity: critical, high, medium, low or informational");
    assert_eq!(shown(&["scan", "--branch", "dev", "-h"]), "page scan");
    assert_eq!(shown(&["scan", "-h", "--branch"]), "page scan");
    assert_eq!(shown(&["scan", "--branch", "-h", "--help"]), "page scan");
}

#[test]
fn work_remove_refuses_an_id_together_with_all() {
    assert_eq!(usage(&["work", "remove", "--all", "abc"]), "`work remove` needs one Scan ID, or `--all`: `elise work remove <scan-id>`");
}

#[test]
fn a_refused_flag_keeps_its_equals_sign_except_for_key_set_which_could_be_given_a_key() {
    assert_eq!(usage(&["usage", "--yes"]), "`usage` does not take `--yes`");
    assert_eq!(usage(&["usage", "--branch=x"]), "`usage` does not take `--branch=x`");
    assert_eq!(usage(&["key", "set", "--api-key=sk-secret"]), "`key set` does not take `--api-key`");
    assert_eq!(usage(&["status", "--branch=x"]), "`status` does not take `--branch=x`");
}

#[test]
fn every_table_row_is_wired_into_the_parser() {
    for spec in table::COMMANDS {
        let words: Vec<String> = spec.name.split('-').map(str::to_string).collect();
        let typed: Vec<&str> = words.iter().map(String::as_str).collect();
        let outcome = shown(&typed);
        assert!(!outcome.contains("unknown command"), "{}: {outcome}", spec.name);

        let mut flags: Vec<(&str, bool)> = spec.flags.iter().map(|flag| (flag.name, flag.value.is_some())).collect();
        flags.extend(spec.flags.iter().filter_map(|flag| flag.short.map(|short| (short, flag.value.is_some()))));
        flags.push(("--no-input", false));
        for (flag, takes_value) in flags {
            let mut args = typed.clone();
            args.push(flag);
            if takes_value {
                args.push("x");
            }
            let outcome = shown(&args);
            assert!(
                !outcome.contains("does not take") && !outcome.contains("unknown command"),
                "{} {flag} is in the table but the parser refuses it: {outcome}",
                spec.name
            );
        }

        let mut args = typed.clone();
        args.push("--not-in-the-table");
        let outcome = shown(&args);
        assert!(outcome.contains("does not take `--not-in-the-table`"), "{}: {outcome}", spec.name);
    }
}

struct Marker {
    value: &'static str,
    expected: &'static str,
}

fn marker(command: &str, flag: &str) -> Marker {
    let (value, expected) = match (command, flag) {
        ("triage", "--status") => ("accepted-risk", "accepted_risk"),
        (_, "--parallel") => ("3", "parallel: 3"),
        (_, "--days") => ("17", "17"),
        (_, "--severity" | "--fail-on") => ("high", "\"high\""),
        (_, "--status") => ("needs_validation", "needs_validation"),
        (_, "--commit") => ("abcdef0123456789abcdef0123456789abcdef01", "abcdef0123456789abcdef0123456789abcdef01"),
        (_, "--of" | "--scan") => ("deadbeefcafe", "deadbeefcafe"),
        ("scans", "--fields") => ("branch", "branch"),
        ("repos", "--fields") => ("url", "url"),
        (_, "--fields") => ("title", "title"),
        (_, "--limit") => ("7", "7"),
        (_, "--timeout") => ("77m", "77m"),
        (_, "--budget") => ("61", "61"),
        _ => ("marker-value", "marker-value"),
    };
    Marker { value, expected }
}

#[test]
fn every_value_flag_of_every_table_command_is_read_by_the_parser() {
    let extras: [&[&str]; 5] = [&[], &["install"], &["aaaaaaaa"], &["aaaaaaaa", "bbbbbbbb"], &["get", "aaaaaaaa", "report.md"]];
    let bases: [&[&str]; 5] = [&[], &["--status", "confirmed"], &["--status", "fixed"], &["--message", "base-text"], &["--json"]];
    for spec in table::COMMANDS {
        let words: Vec<String> = spec.name.split('-').map(str::to_string).collect();
        for flag in table::flags(spec).filter(|flag| flag.value.is_some()) {
            let Marker { value, expected } = marker(spec.name, flag.name);
            let mut tried = Vec::new();
            let mut read = false;
            for base in bases {
                for extra in extras {
                    let mut args: Vec<&str> = words.iter().map(String::as_str).collect();
                    args.extend(base);
                    args.extend(extra);
                    args.extend([flag.name, value]);
                    let outcome = shown(&args);
                    read |= outcome.contains(expected) && !outcome.starts_with("usage:");
                    tried.push(outcome);
                }
            }
            assert!(
                read,
                "{} {} is accepted but its value `{value}` shows in no parsed command. Tried:\n{}",
                spec.name,
                flag.name,
                tried.join("\n")
            );
        }
    }
}
