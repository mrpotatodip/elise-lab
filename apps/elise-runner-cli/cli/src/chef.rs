use crate::store::{debug_only_runner_home_override, settings_file, Slot};
use crate::Exit;
use elise_runner_core::chef::{
    check_line, chef_url, default_dirs, launch_agent_plist, run_helper, Helper, LineRefused, Settings, LAUNCH_AGENT_LABEL,
};
use std::fs;
use std::io::{BufRead, IsTerminal};
use std::path::PathBuf;
use std::process::Command;

const USAGE: &str = "use `elise chef login --url <address> [--dir <folder>]...`, `elise chef run` or `elise chef install`";
const SIGN_IN: &str = "elise: no Chef token. Run `elise chef login --url <address>` first.";

#[derive(Debug)]
pub enum Request {
    Login { url: Option<String>, dirs: Vec<String> },
    Run,
    Install,
}

pub fn parse(args: &[String]) -> Result<Request, String> {
    let Some((sub, rest)) = args.split_first() else { return Err(USAGE.to_string()) };
    match (sub.as_str(), rest) {
        ("run", []) => Ok(Request::Run),
        ("install", []) => Ok(Request::Install),
        ("login", flags) => {
            let (mut url, mut dirs) = (None, Vec::new());
            for pair in flags.chunks(2) {
                match pair {
                    [flag, value] if flag == "--url" => url = Some(value.clone()),
                    [flag, value] if flag == "--dir" => dirs.push(value.clone()),
                    _ => return Err(USAGE.to_string()),
                }
            }
            Ok(Request::Login { url, dirs })
        }
        _ => Err(USAGE.to_string()),
    }
}

fn chef_file() -> PathBuf {
    settings_file().with_file_name("chef.json")
}

fn saved_settings() -> Option<Settings> {
    serde_json::from_str(&fs::read_to_string(chef_file()).ok()?).ok()
}

fn mac_name() -> String {
    let said = Command::new("hostname").output().ok().map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string());
    said.filter(|name| !name.is_empty()).unwrap_or_else(|| "Mac".to_string())
}

fn problem(exit: Exit, message: &str) -> Exit {
    eprintln!("elise: {message}");
    exit
}

fn signed_in() -> Result<(Settings, String), Exit> {
    match (saved_settings(), Slot::chef().tokens().token()) {
        (Some(settings), Some(token)) => Ok((settings, token)),
        _ => {
            eprintln!("{SIGN_IN}");
            Err(Exit::Unpaired)
        }
    }
}

pub fn main(request: Request) -> Exit {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().expect("the async runtime starts");
    match request {
        Request::Login { url, dirs } => runtime.block_on(login(url, dirs)),
        Request::Run => runtime.block_on(run()),
        Request::Install => install(),
    }
}

async fn login(url: Option<String>, dirs: Vec<String>) -> Exit {
    let saved = saved_settings();
    let Some(url) = url.or_else(|| saved.as_ref().map(|settings| settings.url.clone())) else {
        return problem(Exit::Usage, "`chef login` needs Chef's address: --url <address>");
    };
    let url = match chef_url(&url) {
        Ok(url) => url,
        Err(why) => return problem(Exit::Usage, &why),
    };
    let dirs = match dirs.iter().map(|dir| fs::canonicalize(dir).map_err(|_| dir.clone())).collect::<Result<Vec<_>, _>>() {
        Ok(given) if !given.is_empty() => given,
        Ok(_) => match saved.as_ref().map(|settings| settings.dirs.clone()).filter(|dirs| !dirs.is_empty()) {
            Some(dirs) => dirs,
            None => dirs::home_dir().map(|home| default_dirs(&home)).unwrap_or_default(),
        },
        Err(dir) => return problem(Exit::Usage, &format!("there is no folder `{dir}`")),
    };
    if std::io::stdin().is_terminal() {
        eprintln!("Paste the Chef token and press Return (`pbpaste | elise chef login ...` keeps it off the screen):");
    }
    let mut token = String::new();
    let _ = std::io::stdin().lock().read_line(&mut token);
    let token = token.trim();
    if token.is_empty() {
        return problem(Exit::Usage, "no Chef token was given. Make one in the Chef page.");
    }
    let helper_id = saved.map(|settings| settings.helper_id).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let settings = Settings { url, helper_id, dirs };
    match check_line(&settings, token, &mac_name()).await {
        Ok(()) => {}
        Err(LineRefused::Token) => return problem(Exit::Revoked, "Chef refused that token"),
        Err(LineRefused::Unreachable(why)) => return problem(Exit::Offline, &format!("cannot reach {}: {why}", settings.url)),
    }
    let slot = Slot::chef();
    if slot.tokens().save(token).is_err() {
        return problem(Exit::Error, &format!("the token could not be saved to {}", slot.describe()));
    }
    let file = chef_file();
    let written = file
        .parent()
        .map_or(Ok(()), fs::create_dir_all)
        .and_then(|()| fs::write(&file, serde_json::to_string_pretty(&settings).unwrap_or_default()));
    if written.is_err() {
        return problem(Exit::Error, &format!("{} could not be written", file.display()));
    }
    println!("Signed in to {}. The token is in {}.", settings.url, slot.describe());
    if settings.dirs.is_empty() {
        println!("No folder to look for checkouts in. Run login again with --dir <folder>.");
    } else {
        let folders: Vec<String> = settings.dirs.iter().map(|dir| dir.display().to_string()).collect();
        println!("Git checkouts are looked for in {}.", folders.join(", "));
    }
    Exit::Ok
}

async fn run() -> Exit {
    let (settings, token) = match signed_in() {
        Ok(held) => held,
        Err(exit) => return exit,
    };
    let Some(claude) = crate::tools::find_claude() else {
        return problem(Exit::Error, "`claude` (Claude Code) was not found on this computer");
    };
    run_helper(Helper { settings, token, name: mac_name(), claude }).await;
    Exit::Ok
}

fn install() -> Exit {
    if let Err(exit) = signed_in() {
        return exit;
    }
    let test_home = debug_only_runner_home_override();
    if test_home.is_none() && !cfg!(target_os = "macos") {
        return problem(Exit::Error, "`chef install` adds a macOS launch agent; on this computer run `elise chef run` yourself");
    }
    let Some(home) = test_home.clone().or_else(|| dirs::home_dir().map(|home| home.join("Library"))) else {
        return problem(Exit::Error, "this computer has no home folder");
    };
    let Ok(program) = std::env::current_exe() else { return problem(Exit::Error, "elise cannot find its own path") };
    let environment: Vec<(&str, String)> =
        ["PATH", "CLAUDE_CONFIG_DIR"].into_iter().filter_map(|name| std::env::var(name).ok().map(|value| (name, value))).collect();
    let log = home.join("Logs").join("elise-chef.log");
    let plist = home.join("LaunchAgents").join(format!("{LAUNCH_AGENT_LABEL}.plist"));
    let text = launch_agent_plist(&program.display().to_string(), &environment, &log.display().to_string());
    let written =
        [log.parent(), plist.parent()].into_iter().flatten().try_for_each(fs::create_dir_all).and_then(|()| fs::write(&plist, text));
    if written.is_err() {
        return problem(Exit::Error, &format!("{} could not be written", plist.display()));
    }
    if test_home.is_none() {
        if let Err(why) = load(&plist) {
            return problem(Exit::Error, &why);
        }
    }
    println!("Installed {}. It runs `elise chef run` from now on; its output goes to {}.", plist.display(), log.display());
    println!("To remove it: launchctl bootout gui/$(id -u)/{LAUNCH_AGENT_LABEL} && rm '{}'", plist.display());
    Exit::Ok
}

fn load(plist: &std::path::Path) -> Result<(), String> {
    let uid = Command::new("id").arg("-u").output().map_err(|_| "`id -u` did not run".to_string())?;
    let domain = format!("gui/{}", String::from_utf8_lossy(&uid.stdout).trim());
    let _ = Command::new("launchctl").arg("bootout").arg(format!("{domain}/{LAUNCH_AGENT_LABEL}")).output();
    let loaded = Command::new("launchctl").arg("bootstrap").arg(&domain).arg(plist).status();
    match loaded {
        Ok(status) if status.success() => Ok(()),
        _ => Err(format!("launchctl could not load {}", plist.display())),
    }
}
