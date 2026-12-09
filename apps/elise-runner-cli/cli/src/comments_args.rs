use crate::args::{Command, Parsed};
use crate::line::{typed_name, Line};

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

fn message_of(line: &Line, command: &str) -> Result<String, String> {
    match line.value("--message") {
        Some(message) if message.trim().is_empty() => Err("`--message` takes text, not blanks".to_string()),
        Some(message) => Ok(message.to_string()),
        None => Err(format!("`{command}` needs `--message <text>`")),
    }
}

fn build(command: &str, line: &Line) -> Result<Request, String> {
    let json = line.switch("--json");
    let words = line.words();
    let positional: Vec<&str> = words.iter().map(String::as_str).collect();
    let name = |text: &str| text.to_string();
    let repo = || line.value("--repo").map(str::to_string);
    match (command, positional.as_slice()) {
        ("comments", [finding]) => Ok(Request::Comments { finding: name(finding), repo: repo(), json }),
        ("comments", []) => Err("`comments` needs a finding: its fingerprint, or a prefix of 8 or more characters".to_string()),
        ("comment", [finding]) => {
            Ok(Request::Comment { finding: name(finding), repo: repo(), message: message_of(line, "comment")?, json })
        }
        ("comment", []) => Err("`comment` needs a finding: its fingerprint, or a prefix of 8 or more characters".to_string()),
        ("comment-edit", [id]) => Ok(Request::CommentEdit { id: name(id), message: message_of(line, "comment edit")?, json }),
        ("comment-edit", []) => Err("`comment edit` needs a comment ID: `elise comments <finding>` prints them".to_string()),
        ("comment-delete", [id]) => Ok(Request::CommentDelete { id: name(id), yes: line.switch("--yes"), json }),
        ("comment-delete", []) => Err("`comment delete` needs a comment ID: `elise comments <finding>` prints them".to_string()),
        ("signals", []) => Ok(Request::Signals { repo: repo(), json }),
        ("signals-dismiss", [id]) => Ok(Request::SignalsDismiss { id: name(id), json }),
        ("signals-dismiss", []) => Err("`signals dismiss` needs a Signal ID: `elise signals` prints them".to_string()),
        ("signals-settings", []) => match (line.switch("--on"), line.switch("--off")) {
            (true, true) => Err("`signals settings` takes `--on` or `--off`, not both".to_string()),
            (on, off) => Ok(Request::SignalsSettings { enabled: (on || off).then_some(on), json }),
        },
        _ => Err(format!("too many arguments for `{}`", typed_name(command))),
    }
}

pub fn parse(command: &str, line: &Line) -> Option<Parsed> {
    if !COMMANDS.contains(&command) {
        return None;
    }
    Some(match build(command, line) {
        Ok(request) => Parsed::Command(Command::Comments(request)),
        Err(problem) => Parsed::Usage(problem),
    })
}
