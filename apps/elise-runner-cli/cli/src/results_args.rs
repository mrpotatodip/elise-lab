use crate::args::Parsed;
use crate::line::{typed_name, Line};

#[derive(Debug, PartialEq)]
pub enum Request {
    Report { scan: String, full: bool, json: bool },
    Findings { scan: Option<String>, repo: Option<String>, severity: Option<String>, status: Option<String>, open: bool, json: bool },
    Files { scan: String, json: bool },
    FilesGet { scan: String, name: String, out: Option<String>, json: bool },
    Diff { scan: String, json: bool },
    Verdict { repo: String, commit: Option<String>, json: bool },
}

const SEVERITIES: [&str; 5] = ["critical", "high", "medium", "low", "informational"];
const STATUSES: [&str; 2] = ["confirmed", "needs_validation"];
pub const COMMANDS: [&str; 5] = ["report", "findings", "files", "diff", "verdict"];

fn one_of(line: &Line, flag: &str, allowed: &[&str]) -> Result<Option<String>, String> {
    match line.value(flag) {
        Some(value) if !allowed.contains(&value) => Err(format!("`{flag}` takes one of: {}", allowed.join(", "))),
        other => Ok(other.map(str::to_string)),
    }
}

fn commit_of(line: &Line) -> Result<Option<String>, String> {
    match line.value("--commit") {
        Some(commit) if !matches!(commit.len(), 40 | 64) || !commit.chars().all(|character| character.is_ascii_hexdigit()) => {
            Err("`--commit` takes a full commit: 40 hex digits (64 for an upload)".to_string())
        }
        other => Ok(other.map(str::to_ascii_lowercase)),
    }
}

fn file_name_of(name: &str) -> Result<String, String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.starts_with('.') {
        return Err(format!("`{name}` is not a file name: `elise files <scan-id>` lists them"));
    }
    Ok(name.to_string())
}

fn build(command: &str, line: &Line) -> Result<Request, String> {
    let json = line.switch("--json");
    let words = line.words();
    let positional: Vec<&str> = words.iter().map(String::as_str).collect();
    let text = |flag: &str| line.value(flag).map(str::to_string);
    match (command, positional.as_slice()) {
        ("report", [scan]) => Ok(Request::Report { scan: scan.to_string(), full: line.switch("--full"), json }),
        ("report", []) => Err("`report` needs a Scan: a Scan ID, a prefix of 8 or more characters, or `latest`".to_string()),
        ("findings", []) if line.switch("--open") && line.value("--scan").is_some() => Err(
            "`--open` does not go with `--scan`: open is counted over all Scans of the default branch, and one Scan's Findings are not the Repo's open count"
                .to_string(),
        ),
        ("findings", []) => Ok(Request::Findings {
            open: line.switch("--open"),
            scan: text("--scan"),
            repo: text("--repo"),
            severity: one_of(line, "--severity", &SEVERITIES)?,
            status: one_of(line, "--status", &STATUSES)?,
            json,
        }),
        ("files", ["get", scan, name]) => {
            Ok(Request::FilesGet { scan: scan.to_string(), name: file_name_of(name)?, out: text("--out"), json })
        }
        ("files", ["get", ..]) => Err("`files get` needs a Scan and a file name: `elise files get <scan-id> <name>`".to_string()),
        ("files", [scan]) => Ok(Request::Files { scan: scan.to_string(), json }),
        ("files", []) => Err("`files` needs a Scan: a Scan ID, a prefix of 8 or more characters, or `latest`".to_string()),
        ("diff", [scan]) => Ok(Request::Diff { scan: scan.to_string(), json }),
        ("diff", []) => Err("`diff` needs a Scan: a Scan ID, a prefix of 8 or more characters, or `latest`".to_string()),
        ("verdict", [repo]) => Ok(Request::Verdict { repo: repo.to_string(), commit: commit_of(line)?, json }),
        ("verdict", []) => Err("`verdict` needs a repo: a URL, owner/name, gitlab:owner/name, an ID or `.`".to_string()),
        _ => Err(format!("too many arguments for `{}`", typed_name(command))),
    }
}

pub fn parse(command: &str, line: &Line) -> Option<Parsed> {
    if !COMMANDS.contains(&command) {
        return None;
    }
    Some(match build(command, line) {
        Ok(request) => Parsed::Command(crate::args::Command::Results(request)),
        Err(problem) => Parsed::Usage(problem),
    })
}
