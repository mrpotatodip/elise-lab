use crate::args::{Command, Parsed};
use crate::results_args::{take, Taken};
use crate::table::Spec;

#[derive(Debug, PartialEq)]
pub enum Request {
    Comments { finding: String, repo: Option<String>, json: bool },
    Comment { finding: String, repo: Option<String>, message: String, json: bool },
    CommentEdit { id: String, message: String, json: bool },
    CommentDelete { id: String, yes: bool, json: bool },
    Signals { repo: Option<String>, json: bool },
    SignalsDismiss { id: String, json: bool },
    SignalsSettings { enabled: Option<bool>, json: bool },
}

pub const COMMANDS: [&str; 7] = ["comments", "comment", "comment-edit", "comment-delete", "signals", "signals-dismiss", "signals-settings"];

fn message_of(taken: &Taken, command: &str) -> Result<String, String> {
    match taken.value("--message") {
        Some(message) if message.trim().is_empty() => Err("`--message` takes text, not blanks".to_string()),
        Some(message) => Ok(message),
        None => Err(format!("`{command}` needs `--message <text>`")),
    }
}

fn build(command: &str, taken: Taken) -> Result<Request, String> {
    let json = taken.has("--json");
    let positional: Vec<&str> = taken.positional.iter().map(String::as_str).collect();
    let name = |text: &str| text.to_string();
    match (command, positional.as_slice()) {
        ("comments", [finding]) => Ok(Request::Comments { finding: name(finding), repo: taken.value("--repo"), json }),
        ("comments", []) => Err("`comments` needs a finding: its fingerprint, or a prefix of 8 or more characters".to_string()),
        ("comment", [finding]) => {
            Ok(Request::Comment { finding: name(finding), repo: taken.value("--repo"), message: message_of(&taken, "comment")?, json })
        }
        ("comment", []) => Err("`comment` needs a finding: its fingerprint, or a prefix of 8 or more characters".to_string()),
        ("comment-edit", [id]) => Ok(Request::CommentEdit { id: name(id), message: message_of(&taken, "comment edit")?, json }),
        ("comment-edit", []) => Err("`comment edit` needs a comment ID: `elise comments <finding>` prints them".to_string()),
        ("comment-delete", [id]) => Ok(Request::CommentDelete { id: name(id), yes: taken.has("--yes"), json }),
        ("comment-delete", []) => Err("`comment delete` needs a comment ID: `elise comments <finding>` prints them".to_string()),
        ("signals", []) => Ok(Request::Signals { repo: taken.value("--repo"), json }),
        ("signals-dismiss", [id]) => Ok(Request::SignalsDismiss { id: name(id), json }),
        ("signals-dismiss", []) => Err("`signals dismiss` needs a Signal ID: `elise signals` prints them".to_string()),
        ("signals-settings", []) => match (taken.has("--on"), taken.has("--off")) {
            (true, true) => Err("`signals settings` takes `--on` or `--off`, not both".to_string()),
            (on, off) => Ok(Request::SignalsSettings { enabled: (on || off).then_some(on), json }),
        },
        _ => Err(format!("too many arguments for `{command}`")),
    }
}

pub fn parse(command: &str, spec: &Spec, rest: &[String]) -> Option<Parsed> {
    if !COMMANDS.contains(&command) {
        return None;
    }
    let outcome = take(spec, rest).and_then(|taken| build(command, taken));
    Some(match outcome {
        Ok(request) => Parsed::Command(Command::Comments(request)),
        Err(problem) => Parsed::Usage(problem),
    })
}

pub fn renamed(args: &[String]) -> Option<Vec<String>> {
    let [first, second, rest @ ..] = args else { return None };
    let sub = match (first.as_str(), second.as_str()) {
        ("comment", "edit" | "delete") | ("signals", "dismiss" | "settings") => format!("{first}-{second}"),
        _ => return None,
    };
    Some(std::iter::once(sub).chain(rest.iter().cloned()).collect())
}
