use crate::access;
use crate::args::{Command, Parsed};
use crate::commands::fail;
use crate::json;
use crate::line::Line;
use crate::store::Store;
use crate::table::Spec;
use crate::Exit;
use elise_runner_core::cli_repos::{self, RepoRow};
use elise_runner_core::cli_results::{self, Filter, FindingRow};
use elise_runner_core::cli_triage;
use elise_runner_core::engine_client::Scope;
use serde_json::{json, Value};

pub const COMMANDS: [&str; 1] = ["triage"];
const STATUSES: [&str; 4] = ["fixed", "false-positive", "accepted-risk", "duplicate"];
const MIN_PREFIX: usize = 8;
pub const MAX_DAYS: u32 = 90;
const WEAK: &str = "This reason may be too thin: a Signal suggests the note does not say why the risk is acceptable for this finding. It is only a hint, and the decision is saved with it recorded.";

#[derive(Debug, PartialEq)]
pub struct Request {
    pub finding: String,
    pub status: String,
    pub reason: Option<String>,
    pub days: Option<u32>,
    pub of: Option<String>,
    pub repo: Option<String>,
    pub json: bool,
}

fn prefix(text: &str) -> Result<String, String> {
    if text.len() >= MIN_PREFIX && text.len() <= 64 && text.chars().all(|c| c.is_ascii_hexdigit()) {
        return Ok(text.to_ascii_lowercase());
    }
    Err("a finding is named by its fingerprint: 8 to 64 hex characters (`elise findings --json`)".to_string())
}

fn build(line: &Line) -> Result<Request, String> {
    let status = match line.value("--status") {
        Some(status) if STATUSES.contains(&status) => status.replace('-', "_"),
        _ => return Err(format!("`--status` is needed and takes one of: {}", STATUSES.join(", "))),
    };
    let positional = line.positional();
    let [finding] = positional.as_slice() else {
        return Err(
            "`triage` needs one finding: the fingerprint, or a prefix of 8 or more characters (`elise findings --json`)".to_string()
        );
    };
    let finding = prefix(finding)?;
    let of = line.text("--of").map(|of| prefix(&of)).transpose()?;
    let days = match line.value("--days") {
        None => None,
        Some(text) => match text.parse::<u32>() {
            Ok(days) if (1..=MAX_DAYS).contains(&days) => Some(days),
            _ => return Err(format!("`--days` takes a whole number of days from 1 to {MAX_DAYS}")),
        },
    };
    Ok(Request { finding, status, reason: line.text("--reason"), days, of, repo: line.text("--repo"), json: line.switch("--json") })
}

pub fn parse(_spec: &Spec, line: &Line) -> Parsed {
    match build(line) {
        Ok(request) => Parsed::Command(Command::Triage(request)),
        Err(problem) => Parsed::Usage(problem),
    }
}

fn same_repo(repo: &RepoRow, finding: &FindingRow) -> bool {
    [repo.canonical.as_str(), repo.url.as_str()].contains(&finding.repo.as_str()) || repo.name() == finding.repo
}

fn matching<'a>(listed: &'a [FindingRow], prefix: &str, repo: Option<&str>) -> Vec<&'a FindingRow> {
    let mut found: Vec<&FindingRow> = Vec::new();
    for finding in listed.iter().filter(|finding| finding.fingerprint.as_ref().is_some_and(|fp| fp.starts_with(prefix))) {
        let wanted = repo.is_none_or(|repo| finding.repo == repo);
        if wanted && !found.iter().any(|known| known.repo == finding.repo && known.fingerprint == finding.fingerprint) {
            found.push(finding);
        }
    }
    found
}

fn named(finding: &FindingRow) -> Value {
    json!({ "repo": finding.repo, "fingerprint": finding.fingerprint, "title": finding.title })
}

fn ambiguous(json: bool, prefix: &str, many: &[&FindingRow], advice: &str) -> Exit {
    let mut message = format!("`{prefix}` matches {} findings. {advice}:", many.len());
    let matches: Vec<Value> = many
        .iter()
        .map(|finding| {
            message.push_str(&format!("\n  {}  {}", finding.repo, finding.title));
            named(finding)
        })
        .collect();
    access::refuse_with(json, Exit::Usage, "ambiguous_finding", &message, "elise findings", matches)
}

pub async fn run(store: &Store, request: Request) -> Exit {
    let json = request.json;
    let accepting = request.status == "accepted_risk";
    let reason = request.reason.as_deref().map(str::trim).filter(|reason| !reason.is_empty());
    if accepting && reason.is_none() {
        let message = "An accepted risk needs a reason: add `--reason \"why the risk is acceptable\"`.";
        return fail(json, Exit::Usage, "needs_reason", message, "elise help triage");
    }
    if accepting && request.days.is_none() {
        let message = format!("An accepted risk needs a number of days: add `--days <n>` (1 to {MAX_DAYS}; the dashboard offers 7, 14, 30, 60 and {MAX_DAYS}).");
        return fail(json, Exit::Usage, "needs_days", &message, "elise help triage");
    }
    if !accepting && request.days.is_some() {
        let message = "Only an accepted risk takes `--days`: it is how long the acceptance lasts.";
        return fail(json, Exit::Usage, "days_not_allowed", message, "elise help triage");
    }
    let duplicate = request.status == "duplicate";
    if duplicate && request.of.is_none() {
        let message = "A duplicate needs the finding it duplicates: add `--of <finding>`.";
        return fail(json, Exit::Usage, "needs_of", message, "elise help triage");
    }
    if !duplicate && request.of.is_some() {
        let message = "Only a duplicate takes `--of`: it names the finding that is kept.";
        return fail(json, Exit::Usage, "of_not_allowed", message, "elise help triage");
    }
    let client = match access::client(store, Scope::Start, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let wanted = match &request.repo {
        Some(text) => match access::repo(&client, text, json).await {
            Ok(target) => Some(target.repo),
            Err(exit) => return exit,
        },
        None => None,
    };
    let filter = Filter { repo: wanted.as_ref().map(|repo| repo.url.clone()), ..Filter::default() };
    let listed = match cli_results::findings_of_branches(&client, &filter).await {
        Ok(listed) => listed,
        Err(why) => return access::denied(json, why),
    };
    let finding = match matching(&listed, &request.finding, None).as_slice() {
        [] => {
            let message =
                format!("No finding of this Account has a fingerprint starting `{}`. `elise findings --json` lists them.", request.finding);
            return fail(json, Exit::Error, "finding_not_found", &message, "elise findings");
        }
        [one] => *one,
        many => return ambiguous(json, &request.finding, many, "Add `--repo`, or give more of the fingerprint"),
    };
    if request.status == "false_positive" && finding.status == "needs_validation" && reason.is_none() {
        let message = "This finding is not proven, so a false positive needs a reason: add `--reason \"what you checked\"`.";
        return fail(json, Exit::Usage, "needs_reason", message, "elise help triage");
    }
    let kept = match &request.of {
        None => None,
        Some(of) => match matching(&listed, of, Some(&finding.repo)).as_slice() {
            [] => {
                let message = format!(
                    "No finding of {} has a fingerprint starting `{of}`. A duplicate and the finding it keeps are in the same repo.",
                    finding.repo
                );
                return fail(json, Exit::Error, "finding_not_found", &message, "elise findings");
            }
            [one] => Some(*one),
            many => return ambiguous(json, of, many, "Give more of the fingerprint"),
        },
    };
    let fingerprint = finding.fingerprint.clone().unwrap_or_default();
    let repo = match wanted {
        Some(repo) => repo,
        None => match cli_repos::list_repos(&client).await {
            Ok(repos) => match repos.into_iter().find(|repo| same_repo(repo, finding)) {
                Some(repo) => repo,
                None => return fail(json, Exit::Error, "repo_not_found", "The finding's repo is not in this Account.", "elise repos"),
            },
            Err(why) => return access::denied(json, why),
        },
    };
    let mut body = json!({ "repo": repo.url, "fingerprint": fingerprint, "status": request.status });
    if let Some(reason) = reason {
        body["note"] = json!(reason);
    }
    if let Some(days) = request.days {
        body["acceptDays"] = json!(days);
    }
    if let Some(kept) = kept {
        body["duplicateOf"] = json!(kept.fingerprint);
    }
    let mut warning = None;
    if let Some(reason) = reason.filter(|_| accepting) {
        match cli_triage::check_reason(&client, &repo.url, &fingerprint, reason).await {
            Ok(Some(signal)) => {
                eprintln!("{WEAK}");
                body["signalId"] = json!(signal.id);
                warning = Some(json!({ "code": "weak_reason", "message": WEAK, "signalId": signal.id }));
            }
            Ok(None) => {}
            Err(why) => return access::denied(json, why),
        }
    }
    let saved = match cli_triage::save(&client, &body).await {
        Ok(saved) => saved,
        Err(why) => return access::denied(json, why),
    };
    if json {
        let fields = json!({
            "finding": named(finding),
            "triage": { "status": saved.status, "note": saved.note, "acceptedUntil": saved.accepted_until },
            "duplicateOf": kept.map(named),
            "warning": warning,
        });
        return json::emit(Exit::Ok, fields, None);
    }
    let until = saved.accepted_until.as_deref().map(|at| format!(" until {}", at.get(..10).unwrap_or(at))).unwrap_or_default();
    let of = kept.map(|kept| format!(" of {}", kept.title)).unwrap_or_default();
    println!("{}: {}{of}{until} ({})", finding.title, saved.status.replace('_', " "), finding.repo);
    Exit::Ok
}
