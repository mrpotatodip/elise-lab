pub mod access;
pub mod archives;
pub mod args;
pub mod browser;
pub mod chef;
pub mod commands;
pub mod comments;
pub mod comments_args;
pub mod completions;
pub mod help;
pub mod json;
pub mod line;
pub mod local_work;
pub mod manage;
pub mod manage_args;
pub mod repos;
pub mod results;
pub mod results_args;
pub mod scan;
pub mod scan_args;
pub mod scans;
pub mod shape;
pub mod skill;
pub mod store;
pub mod table;
pub mod tools;
pub mod triage;
pub mod usage;
pub mod usage_args;
pub mod work;

use args::{Command, Parsed};
use std::io::IsTerminal;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Exit {
    Ok = 0,
    Error = 1,
    Usage = 2,
    Unpaired = 3,
    Revoked = 4,
    Offline = 5,
    NothingToClaim = 6,
    StoppedFromElise = 7,
    TimedOut = 8,
    PartialScan = 9,
    FindingsFound = 10,
}

#[cfg(debug_assertions)]
fn debug_only_parse_only() -> bool {
    std::env::var_os("ELISE_PARSE_ONLY").is_some_and(|value| !value.is_empty())
}

#[cfg(not(debug_assertions))]
fn debug_only_parse_only() -> bool {
    false
}

fn usage_error(args: &[String], problem: &str, retry: Option<String>) -> Exit {
    eprintln!("elise: {problem}\nRun `elise --help` for the commands.");
    if args.iter().any(|arg| arg == "--json") {
        let next = args::help_for_failure(args);
        let failure = json::Failure { code: "usage", message: problem, next: &next };
        let mut shown = json::result(Exit::Usage, serde_json::json!({}), Some(failure));
        if let Some(retry) = retry {
            shown["error"]["retry"] = serde_json::json!(retry);
        }
        println!("{shown}");
    }
    Exit::Usage
}

pub fn main(args: &[String]) -> Exit {
    let command = match args::parse(args) {
        Parsed::Command(command) => {
            if debug_only_parse_only() {
                println!("{}", serde_json::json!({ "parsed": format!("{command:?}") }));
                return Exit::Ok;
            }
            command
        }
        Parsed::Chef(request) => return chef::main(request),
        Parsed::Help => {
            print!("{}", help::overview());
            return Exit::Ok;
        }
        Parsed::Page(spec) => {
            print!("{}", help::page(spec));
            return Exit::Ok;
        }
        Parsed::Topic(topic) => {
            print!("{}", help::topic(topic));
            return Exit::Ok;
        }
        Parsed::Commands { json, markdown, only } => {
            if markdown {
                print!("{}", help::reference_markdown());
            } else if json {
                println!("{}", help::commands_json(only));
            } else {
                print!("{}", help::commands_list());
            }
            return Exit::Ok;
        }
        Parsed::Completions(shell) => {
            return match completions::script(&shell) {
                Some(script) => {
                    print!("{script}");
                    Exit::Ok
                }
                None => {
                    eprintln!("elise: no completions for `{shell}`. Supported shells: {}", completions::supported());
                    Exit::Usage
                }
            };
        }
        Parsed::Version => {
            if debug_only_parse_only() {
                println!("{}", serde_json::json!({ "parsed": "Version" }));
                return Exit::Ok;
            }
            let build = option_env!("ELISE_BUILD").map(|build| format!(" ({build})")).unwrap_or_default();
            println!("elise {}{build}", env!("CARGO_PKG_VERSION"));
            return Exit::Ok;
        }
        Parsed::Usage(problem) => return usage_error(args, &problem, None),
        Parsed::Mistyped { problem, wrong, right } => {
            return usage_error(args, &problem, args::retry_line(args, &wrong, &right));
        }
    };
    if !matches!(command, Command::SkillInstall { .. } | Command::Doctor { .. }) {
        skill::warn_if_out_of_date();
    }
    let interactive = !args.iter().any(|arg| arg == "--no-input")
        && (std::io::stdin().is_terminal() || std::env::var_os("ELISE_TEST_TERMINAL").is_some());
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().expect("the async runtime starts");
    let store = store::Store::open();
    runtime.block_on(async {
        match command {
            Command::Pair { code, yes, print_token, json } => commands::pair(&store, &code, yes, print_token, interactive, json).await,
            Command::Login { no_browser, json } => commands::login(&store, no_browser, json).await,
            Command::Status { json } => commands::status(&store, json).await,
            Command::Doctor { hosts, json } => commands::doctor(&store, &hosts, json).await,
            Command::Unpair { json } => commands::unpair(&store, json).await,
            Command::Run { once, parallel, json, verbose } => commands::run(&store, once, parallel, json, verbose).await,
            Command::Resume { scan_id, json } => scans::resume(&store, &scan_id, json).await,
            Command::Scans { repo, shape, json } => scans::scans(&store, repo.as_deref(), &shape, json).await,
            Command::ScanShow { scan_id, json } => scans::show(&store, &scan_id, json).await,
            Command::Trace { scan_id, summary, json } => scans::trace(&store, &scan_id, summary, json).await,
            Command::Stop { scan_id, json } => scans::stop(&store, &scan_id, json).await,
            Command::ArchivesAdd { app, file, json } => archives::add(&store, &app, &file, json).await,
            Command::ArchivesList { app, json } => archives::list(&store, &app, json).await,
            Command::ArchivesRemove { app, archive, yes, json } => archives::remove(&store, &app, &archive, yes, interactive, json).await,
            Command::ArchivesRename { app, name, json } => archives::rename(&store, &app, &name, json).await,
            Command::Repos { shape, json } => repos::repos(&store, &shape, json).await,
            Command::Runners { json } => scan::runners(&store, json).await,
            Command::Repo { repo, json } => repos::repo(&store, &repo, json).await,
            Command::Scan(args) => scan::scan(&store, &args, interactive).await,
            Command::SkillInstall { dir, json } => skill::install(dir.as_deref(), json),
            Command::WorkList { json } => work::list(json),
            Command::WorkRemove { scan_id, yes, json } => work::remove(scan_id.as_deref(), yes, interactive, json),
            Command::Results(request) => results::run(&store, request).await,
            Command::Comments(request) => comments::run(&store, request, interactive).await,
            Command::Manage(request) => manage::run(&store, request, interactive).await,
            Command::Triage(request) => triage::run(&store, request).await,
            Command::Usage(request) => usage::run(&store, request, interactive).await,
        }
    })
}
