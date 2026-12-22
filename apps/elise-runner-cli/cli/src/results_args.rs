use crate::args::Parsed;
use crate::line::{self, Line};
use crate::shape::{self, Shape};
use crate::table::Spec;

#[derive(Debug, PartialEq)]
pub enum Request {
    Report {
        scan: String,
        full: bool,
        json: bool,
    },
    Findings {
        scan: Option<String>,
        repo: Option<String>,
        severity: Option<String>,
        status: Option<String>,
        open: bool,
        summary: bool,
        shape: Shape,
        json: bool,
    },
    Finding {
        finding: String,
        repo: Option<String>,
        json: bool,
    },
    Files {
        scan: String,
        json: bool,
    },
    FilesGet {
        scan: String,
        name: String,
        out: Option<String>,
        json: bool,
    },
    Diff {
        scan: String,
        json: bool,
    },
    Verdict {
        repo: String,
        commit: Option<String>,
        json: bool,
    },
}

pub const SEVERITIES: [&str; 5] = ["critical", "high", "medium", "low", "informational"];
const COMMIT_LENGTH: usize = 40;
const UPLOAD_COMMIT_LENGTH: usize = 64;
pub const STATUSES: [&str; 2] = ["confirmed", "needs_validation"];
pub const COMMANDS: [&str; 6] = ["report", "findings", "finding", "files", "diff", "verdict"];

pub fn commit_about() -> String {
    format!("a full commit: {COMMIT_LENGTH} hex digits ({UPLOAD_COMMIT_LENGTH} for an upload)")
}

fn commit_of(line: &Line) -> Result<Option<String>, String> {
    match line.value("--commit") {
        Some(commit)
            if ![COMMIT_LENGTH, UPLOAD_COMMIT_LENGTH].contains(&commit.len())
                || !commit.chars().all(|character| character.is_ascii_hexdigit()) =>
        {
            Err(format!("`--commit` takes {}", commit_about()))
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

fn build(spec: &Spec, line: &Line) -> Result<Request, String> {
    let json = line.switch("--json");
    let positional = line.positional();
    let text = |flag: &str| line.text(flag);
    match (spec.name, positional.as_slice()) {
        ("report", [scan]) => Ok(Request::Report { scan: scan.to_string(), full: line.switch("--full"), json }),
        ("report", []) => Err("`report` needs a Scan: a Scan ID, a prefix of 8 or more characters, or `latest`".to_string()),
        ("findings", []) if line.switch("--open") && line.value("--scan").is_some() => Err(
            "`--open` does not go with `--scan`: open is counted over all Scans of the default branch, and one Scan's Findings are not the Repo's open count"
                .to_string(),
        ),
        ("findings", []) if line.switch("--summary") && line.value("--scan").is_some() => Err(
            "`--summary` does not go with `--scan`: it counts what is open over all Scans of the default branch, and one Scan's Findings are not the Repo's open count"
                .to_string(),
        ),
        ("findings", []) => {
            let summary = line.switch("--summary");
            if summary && (line.value("--fields").is_some() || line.value("--limit").is_some()) {
                return Err("`--summary` does not go with `--fields` or `--limit`: it prints counts only".to_string());
            }
            let shape = shape::parse(line, json, &crate::results::FINDING_NAMES)?;
            Ok(Request::Findings {
                open: line.switch("--open"),
                summary,
                scan: text("--scan"),
                repo: text("--repo"),
                severity: text("--severity"),
                status: text("--status"),
                shape,
                json,
            })
        }
        ("finding", [finding]) => Ok(Request::Finding { finding: crate::triage::prefix(finding)?, repo: text("--repo"), json }),
        ("finding", _) => Err(
            "`finding` needs one finding: the fingerprint, or a prefix of 8 or more characters (`elise findings --json`)".to_string(),
        ),
        ("files", ["get", scan, name]) => {
            Ok(Request::FilesGet { scan: scan.to_string(), name: file_name_of(name)?, out: text("--out"), json })
        }
        ("files", ["get", ..]) => Err("`files get` needs a Scan and a file name: `elise files get <scan-id> <name>`".to_string()),
        ("files", [scan]) => Ok(Request::Files { scan: scan.to_string(), json }),
        ("files", []) => Err("`files` needs a Scan: a Scan ID, a prefix of 8 or more characters, or `latest`".to_string()),
        ("diff", [scan]) => Ok(Request::Diff { scan: scan.to_string(), json }),
        ("diff", []) => Err("`diff` needs a Scan: a Scan ID, a prefix of 8 or more characters, or `latest`".to_string()),
        ("verdict", [repo]) => Ok(Request::Verdict { repo: repo.to_string(), commit: commit_of(line)?, json }),
        ("verdict", []) => Err("`verdict` needs a repo: a URL, owner/name, gitlab:owner/name, tanstack:owner/name, an ID or `.`".to_string()),
        _ => Err(line::too_many(spec, &positional)),
    }
}

pub fn parse(spec: &Spec, line: &Line) -> Parsed {
    if spec.name == "findings" {
        for (flag, allowed) in [("--severity", &SEVERITIES[..]), ("--status", &STATUSES[..])] {
            if let Err(refusal) = line::one_of(line, flag, allowed) {
                return refusal.into();
            }
        }
    }
    match build(spec, line) {
        Ok(request) => Parsed::Command(crate::args::Command::Results(request)),
        Err(problem) => Parsed::Usage(problem),
    }
}
