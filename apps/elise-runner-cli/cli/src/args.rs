use crate::line::{self, Line, Refusal};
use crate::scan_args::ScanArgs;
use crate::suggest::{self, Fix};
use crate::table::{self, Spec, Topic, MAX_PARALLEL};

#[derive(Debug, PartialEq)]
pub enum Command {
    Pair { code: String, yes: bool, print_token: bool, json: bool },
    Login { no_browser: bool, json: bool },
    Status { json: bool },
    Doctor { hosts: Vec<String>, json: bool },
    Unpair { json: bool },
    Run { once: bool, parallel: usize, json: bool, verbose: bool },
    Resume { scan_id: String, json: bool },
    Repos { shape: crate::shape::Shape, json: bool },
    Runners { json: bool },
    Repo { repo: String, json: bool },
    Scan(Box<ScanArgs>),
    Scans { repo: Option<String>, shape: crate::shape::Shape, json: bool },
    ScanShow { scan_id: String, json: bool },
    Trace { scan_id: String, summary: bool, json: bool },
    Stop { scan_id: String, json: bool },
    ArchivesAdd { app: String, file: String, json: bool },
    ArchivesList { app: String, json: bool },
    ArchivesRemove { app: String, archive: String, yes: bool, json: bool },
    ArchivesRename { app: String, name: String, json: bool },
    SkillInstall { dir: Option<String>, json: bool },
    WorkList { json: bool },
    WorkRemove { scan_id: Option<String>, yes: bool, json: bool },
    Results(crate::results_args::Request),
    Comments(crate::comments_args::Request),
    Manage(crate::manage_args::Request),
    Triage(crate::triage::Request),
    Usage(crate::usage_args::Request),
}

pub enum Parsed {
    Command(Command),
    Help,
    Page(&'static Spec),
    Topic(&'static Topic),
    Commands { json: bool, markdown: bool, only: Option<&'static Spec> },
    Completions(String),
    Version,
    Usage(String),
    Fixable { problem: String, fix: Fix },
    Chef(crate::chef::Request),
}

impl From<Refusal> for Parsed {
    fn from(refusal: Refusal) -> Self {
        match refusal.fix {
            Some(fix) => Parsed::Fixable { problem: refusal.problem, fix },
            None => Parsed::Usage(refusal.problem),
        }
    }
}

type Area = (&'static [&'static str], fn(&Spec, &Line) -> Parsed);

const AREAS: [Area; 5] = [
    (&crate::results_args::COMMANDS, crate::results_args::parse),
    (&crate::comments_args::COMMANDS, crate::comments_args::parse),
    (&crate::manage_args::COMMANDS, crate::manage_args::parse),
    (&crate::triage::COMMANDS, crate::triage::parse),
    (&crate::usage_args::COMMANDS, crate::usage_args::parse),
];

fn unknown_command(command: &str) -> Parsed {
    let Some(name) = suggest::closest_command(command) else {
        return Parsed::Usage(format!("unknown command `{command}`"));
    };
    let problem = format!("unknown command `{command}`. Did you mean `elise {}`?", table::typed_name(name));
    match suggest::only_command(command) {
        Some(only) => Parsed::Fixable { problem, fix: Fix::new(command, only) },
        None => Parsed::Usage(problem),
    }
}

fn help_for(wanted: &str) -> Parsed {
    if let Some(topic) = table::topic(wanted) {
        return Parsed::Topic(topic);
    }
    match table::command(wanted) {
        Some(spec) => Parsed::Page(spec),
        None => Parsed::Usage(format!("no help for `{wanted}`. Run `elise help` for the commands and topics")),
    }
}

fn missing_subcommand(args: &[String]) -> Option<String> {
    suggest::group_of(args).and_then(|group| table::needs_subcommand(&group))
}

fn takes_value(spec: &Spec, argument: &str) -> bool {
    table::parsed_flags(spec).any(|flag| flag.value.is_some() && (flag.name == argument || flag.short == Some(argument)))
}

fn wants_help(args: &[String]) -> bool {
    let spec = args.iter().find(|arg| !arg.starts_with('-')).and_then(|first| table::command(first));
    args.iter().enumerate().any(|(index, arg)| {
        let given_as_a_value = index > 0 && spec.is_some_and(|spec| takes_value(spec, &args[index - 1]));
        (arg == "--help" || arg == "-h") && !given_as_a_value
    })
}

pub fn parse(args: &[String]) -> Parsed {
    if let [first, rest @ ..] = args {
        if first == "chef" {
            return crate::chef::parse(rest).map_or_else(Parsed::Usage, Parsed::Chef);
        }
    }
    let joined = suggest::joined_command(args);
    let args = joined.as_deref().unwrap_or(args);
    let wants_help = wants_help(args);
    if !wants_help {
        if let Some(problem) = missing_subcommand(args) {
            return Parsed::Usage(problem);
        }
    }
    if wants_help {
        return match args.iter().find(|arg| !arg.starts_with('-')).and_then(|first| table::command(first)) {
            Some(spec) => Parsed::Page(spec),
            None => Parsed::Help,
        };
    }
    let before_command = args.iter().take_while(|arg| arg.starts_with('-'));
    if before_command.into_iter().any(|arg| arg == "--version" || arg == "-V") {
        return Parsed::Version;
    }
    let Some((command, rest)) = args.split_first() else {
        return Parsed::Usage("no command given".to_string());
    };
    let Some(spec) = table::command(command) else {
        return unknown_command(command);
    };
    let line = match line::parse(spec, rest) {
        Ok(line) => line,
        Err(refusal) => return refusal.into(),
    };
    if let Some((_, parse)) = AREAS.iter().find(|(names, _)| names.contains(&command.as_str())) {
        return parse(spec, &line);
    }
    let parallel = match line.value("--parallel").map(str::parse::<usize>) {
        None => 1,
        Some(Ok(count)) if (1..=MAX_PARALLEL).contains(&count) => count,
        Some(_) => return Parsed::Usage(line::missing_value(spec, "--parallel")),
    };
    let dir = line.text("--dir");
    let repo = line.text("--repo");
    let positional = line.positional();
    let has = |name: &str| line.switch(name);
    match (command.as_str(), positional.as_slice()) {
        ("pair", [code]) => Parsed::Command(Command::Pair {
            code: code.to_string(),
            yes: has("--yes"),
            print_token: has("--print-token"),
            json: has("--json"),
        }),
        ("pair", []) => Parsed::Usage("`pair` needs the pairing code from Elise".to_string()),
        ("login", []) => Parsed::Command(Command::Login { no_browser: has("--no-browser"), json: has("--json") }),
        ("status", []) => Parsed::Command(Command::Status { json: has("--json") }),
        ("doctor", hosts) => {
            Parsed::Command(Command::Doctor { hosts: hosts.iter().map(|host| host.to_ascii_lowercase()).collect(), json: has("--json") })
        }
        ("unpair", []) => Parsed::Command(Command::Unpair { json: has("--json") }),
        ("run", []) => Parsed::Command(Command::Run { once: has("--once"), parallel, json: has("--json"), verbose: has("--verbose") }),
        ("resume", [scan_id]) => Parsed::Command(Command::Resume { scan_id: scan_id.to_string(), json: has("--json") }),
        ("resume", []) => Parsed::Usage("`resume` needs a Scan: a full ID, a prefix of 8 or more characters, or `latest`".to_string()),
        ("repos", []) => match crate::shape::parse(&line, has("--json"), &crate::repos::REPO_NAMES) {
            Ok(shape) => Parsed::Command(Command::Repos { shape, json: has("--json") }),
            Err(problem) => Parsed::Usage(problem),
        },
        ("runners", []) => Parsed::Command(Command::Runners { json: has("--json") }),
        ("repo", [repo]) => Parsed::Command(Command::Repo { repo: repo.to_string(), json: has("--json") }),
        ("repo", []) => {
            Parsed::Usage("`repo` needs a repo: a URL, owner/name, gitlab:owner/name, tanstack:owner/name, an ID or `.`".to_string())
        }
        ("scan", [] | [_]) => {
            Parsed::Command(Command::Scan(Box::new(ScanArgs::from_line(&line, positional.first().map(|repo| repo.to_string())))))
        }
        ("scans", []) => match crate::shape::parse(&line, has("--json"), &crate::scans::SCAN_NAMES) {
            Ok(shape) => Parsed::Command(Command::Scans { repo, shape, json: has("--json") }),
            Err(problem) => Parsed::Usage(problem),
        },
        ("scan-show", [scan_id]) => Parsed::Command(Command::ScanShow { scan_id: scan_id.to_string(), json: has("--json") }),
        ("scan-show", []) => {
            Parsed::Usage("`scan show` needs a Scan: a full ID, a prefix of 8 or more characters, or `latest`".to_string())
        }
        ("trace", [scan_id]) => {
            Parsed::Command(Command::Trace { scan_id: scan_id.to_string(), summary: has("--summary"), json: has("--json") })
        }
        ("trace", []) => Parsed::Usage("`trace` needs a Scan: a full ID, a prefix of 8 or more characters, or `latest`".to_string()),
        ("stop", [scan_id]) => Parsed::Command(Command::Stop { scan_id: scan_id.to_string(), json: has("--json") }),
        ("stop", []) => Parsed::Usage("`stop` needs a Scan: a full ID, a prefix of 8 or more characters, or `latest`".to_string()),
        ("archives-add", [app, file]) => {
            Parsed::Command(Command::ArchivesAdd { app: app.to_string(), file: file.to_string(), json: has("--json") })
        }
        ("archives-add", _) => {
            Parsed::Usage("`archives add` needs an upload app and a .zip file: `elise archives add <app> <file>`".to_string())
        }
        ("archives-list", [app]) => Parsed::Command(Command::ArchivesList { app: app.to_string(), json: has("--json") }),
        ("archives-list", _) => Parsed::Usage("`archives list` needs an upload app: a name or an ID".to_string()),
        ("archives-remove", [app, archive]) => Parsed::Command(Command::ArchivesRemove {
            app: app.to_string(),
            archive: archive.to_string(),
            yes: has("--yes"),
            json: has("--json"),
        }),
        ("archives-remove", _) => {
            Parsed::Usage("`archives remove` needs an upload app and a zip: `elise archives remove <app> <label or ID>`".to_string())
        }
        ("archives-rename", [app, name]) => {
            Parsed::Command(Command::ArchivesRename { app: app.to_string(), name: name.to_string(), json: has("--json") })
        }
        ("archives-rename", [] | [_]) => {
            Parsed::Usage("`archives rename` needs an upload app and its new name: `elise archives rename <app> <name>`".to_string())
        }
        ("work-list", []) => Parsed::Command(Command::WorkList { json: has("--json") }),
        ("work-remove", [scan_id]) if !has("--all") => {
            Parsed::Command(Command::WorkRemove { scan_id: Some(scan_id.to_string()), yes: has("--yes"), json: has("--json") })
        }
        ("work-remove", []) if has("--all") => {
            Parsed::Command(Command::WorkRemove { scan_id: None, yes: has("--yes"), json: has("--json") })
        }
        ("work-remove", _) => Parsed::Usage("`work remove` needs one Scan ID, or `--all`: `elise work remove <scan-id>`".to_string()),
        ("help", []) => Parsed::Help,
        ("help", [wanted]) => help_for(wanted),
        ("completions", [shell]) => Parsed::Completions(shell.to_string()),
        ("completions", []) => Parsed::Usage(format!("`completions` needs a shell: {}", crate::completions::supported())),
        ("skill", ["install"]) => Parsed::Command(Command::SkillInstall { dir, json: has("--json") }),
        ("skill", []) => Parsed::Usage("`skill` needs a subcommand: `elise skill install`".to_string()),
        ("skill", [other, ..]) if *other != "install" => {
            Parsed::Usage(format!("unknown `skill` subcommand `{other}`. Use `elise skill install`"))
        }
        ("commands", []) if has("--json") && has("--markdown") => {
            Parsed::Usage("`commands` takes `--json` or `--markdown`, not both".to_string())
        }
        ("commands", []) => Parsed::Commands { json: has("--json"), markdown: has("--markdown"), only: None },
        ("commands", [wanted]) if has("--json") && !has("--markdown") => match table::command(wanted) {
            Some(spec) => Parsed::Commands { json: true, markdown: false, only: Some(spec) },
            None => Parsed::Usage(format!("no command `{wanted}`. Run `elise commands` for the list")),
        },
        ("commands", [_]) => Parsed::Usage("`commands <name>` needs `--json`; `elise <command> --help` prints the page".to_string()),
        _ => Parsed::Usage(line::too_many(spec, &positional)),
    }
}
