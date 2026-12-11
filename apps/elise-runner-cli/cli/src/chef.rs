use crate::store::{debug_only_runner_home_override, settings_file, Slot};
use crate::Exit;
use elise_runner_core::chef::{self, run_helper, Helper, LoginFailed, Settings, LAUNCH_AGENT_LABEL};
use std::io::{BufRead, IsTerminal};
use std::path::PathBuf;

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

fn problem(exit: Exit, message: &str) -> Exit {
    eprintln!("elise: {message}");
    exit
}

fn signed_in() -> Result<(Settings, String), Exit> {
    match (chef::saved_settings(&chef_file()), Slot::chef().tokens().token()) {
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
    let file = chef_file();
    let settings = match chef::login_settings(chef::saved_settings(&file), url, &dirs, dirs::home_dir().as_deref()) {
        Ok(settings) => settings,
        Err(why) => return problem(Exit::Usage, &why),
    };
    if std::io::stdin().is_terminal() {
        eprintln!("Paste the Chef helper token and press Return (`pbpaste | elise chef login ...` keeps it off the screen):");
    }
    let mut token = String::new();
    let _ = std::io::stdin().lock().read_line(&mut token);
    let token = token.trim();
    if token.is_empty() {
        return problem(Exit::Usage, "no Chef token was given. Make a helper token in the Chef page.");
    }
    let slot = Slot::chef();
    match chef::login(&settings, token, slot.tokens(), &file).await {
        Ok(()) => {}
        Err(LoginFailed::Refused) => return problem(Exit::Revoked, "Chef refused that token. This computer needs a helper token."),
        Err(LoginFailed::Unreachable(why)) => return problem(Exit::Offline, &format!("cannot reach {}: {why}", settings.url)),
        Err(LoginFailed::TokenNotSaved) => return problem(Exit::Error, &format!("the token could not be saved to {}", slot.describe())),
        Err(LoginFailed::NotWritten) => return problem(Exit::Error, &format!("{} could not be written", file.display())),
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
    if let Err(why) = chef::check_claude(&claude).await {
        return problem(Exit::Error, &why);
    }
    run_helper(Helper { settings, token, name: chef::mac_name().await, claude, log }).await;
    Exit::Ok
}

fn log(line: &str) {
    eprintln!("elise chef: {line}");
}

fn shell_quoted(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}

fn install() -> Exit {
    if let Err(exit) = signed_in() {
        return exit;
    }
    let installed = match chef::install(debug_only_runner_home_override()) {
        Ok(installed) => installed,
        Err(why) => return problem(Exit::Error, &why),
    };
    let plist = installed.plist.display();
    println!("Installed {plist}. It runs `elise chef run` from now on; its output goes to {}.", installed.log.display());
    println!("To remove it: launchctl bootout gui/$(id -u)/{LAUNCH_AGENT_LABEL} && rm {}", shell_quoted(&plist.to_string()));
    Exit::Ok
}

#[cfg(test)]
mod tests {
    use super::shell_quoted;

    #[test]
    fn a_quote_in_a_path_cannot_end_the_quoting_of_the_remove_command() {
        assert_eq!(shell_quoted("/Users/o'neil/a.plist"), r"'/Users/o'\''neil/a.plist'");
    }
}
