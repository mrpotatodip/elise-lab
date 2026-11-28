use crate::access;
use crate::args::{Command, Parsed};
use crate::commands::fail;
use crate::json;
use crate::results_args::take;
use crate::store::Store;
use crate::table::Spec;
use crate::Exit;
use elise_runner_core::cli_repos::{self, RepoRow};
use elise_runner_core::cli_results::{self, Filter, FindingRow};
use elise_runner_core::cli_triage;
use elise_runner_core::engine_client::Scope;
use serde_json::{json, Value};

pub const COMMANDS: [&str; 1] = ["triage"];
const STATUSES: [&str; 3] = ["fixed", "false-positive", "accepted-risk"];
const MIN_PREFIX: usize = 8;
const MAX_DAYS: u32 = 90;
const WEAK: &str = "This reason may be too thin: a Signal suggests the note does not say why the risk is acceptable for this finding. It is only a hint, and the decision is saved with it recorded.";

#[derive(Debug, PartialEq)]
pub struct Request {
    pub finding: String,
    pub status: String,
    pub reason: Option<String>,
    pub days: Option<u32>,
    pub repo: Option<String>,
    pub json: bool,
}

pub fn parse(command: &str, spec: &Spec, rest: &[String]) -> Option<Parsed> {
    if !COMMANDS.contains(&command) {
        return None;
    }
    let built = take(spec, rest).and_then(|taken| {
        let status = match taken.value("--status") {
            Some(status) if STATUSES.contains(&status.as_str()) => status.replace('-', "_"),
            _ => return Err(format!("`--status` is needed and takes one of: {}", STATUSES.join(", "))),
        };
        let [finding] = taken.positional.as_slice() else {
            return Err(
                "`triage` needs one finding: the fingerprint, or a prefix of 8 or more characters (`elise findings --json`)".to_string()
            );
        };
        let prefix_ok = finding.len() >= MIN_PREFIX && finding.len() <= 64 && finding.chars().all(|c| c.is_ascii_hexdigit());
        if !prefix_ok {
            return Err("a finding is named by its fingerprint: 8 to 64 hex characters (`elise findings --json`)".to_string());
        }
        let days = match taken.value("--days") {
            None => None,
            Some(text) => match text.parse::<u32>() {
                Ok(days) if (1..=MAX_DAYS).contains(&days) => Some(days),
                _ => return Err(format!("`--days` takes a whole number of days from 1 to {MAX_DAYS}")),
            },
        };
        Ok(Request {
            finding: finding.to_ascii_lowercase(),
            status,
            reason: taken.value("--reason"),
            days,
            repo: taken.value("--repo"),
            json: taken.has("--json"),
        })
    });
    Some(match built {
        Ok(request) => Parsed::Command(Command::Triage(request)),
        Err(problem) => Parsed::Usage(problem),
    })
}

fn same_repo(repo: &RepoRow, finding: &FindingRow) -> bool {
    [repo.canonical.as_str(), repo.url.as_str()].contains(&finding.repo.as_str()) || repo.name() == finding.repo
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
    let mut found: Vec<&FindingRow> = Vec::new();
    for finding in listed.iter().filter(|finding| finding.fingerprint.as_ref().is_some_and(|fp| fp.starts_with(&request.finding))) {
        if !found.iter().any(|known| known.repo == finding.repo && known.fingerprint == finding.fingerprint) {
            found.push(finding);
        }
    }
    let finding = match found.as_slice() {
        [] => {
            let message =
                format!("No finding of this Account has a fingerprint starting `{}`. `elise findings --json` lists them.", request.finding);
            return fail(json, Exit::Error, "finding_not_found", &message, "elise findings");
        }
        [one] => *one,
        many => {
            let mut message =
                format!("`{}` matches {} findings. Add `--repo`, or give more of the fingerprint:", request.finding, many.len());
            let matches: Vec<Value> = many
                .iter()
                .map(|finding| {
                    message.push_str(&format!("\n  {}  {}", finding.repo, finding.title));
                    json!({ "repo": finding.repo, "fingerprint": finding.fingerprint, "title": finding.title })
                })
                .collect();
            return access::refuse_with(json, Exit::Usage, "ambiguous_finding", &message, "elise findings", matches);
        }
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
            "finding": { "repo": finding.repo, "fingerprint": fingerprint, "title": finding.title },
            "triage": { "status": saved.status, "note": saved.note, "acceptedUntil": saved.accepted_until },
            "warning": warning,
        });
        return json::emit(Exit::Ok, fields, None);
    }
    let until = saved.accepted_until.as_deref().map(|at| format!(" until {}", at.get(..10).unwrap_or(at))).unwrap_or_default();
    println!("{}: {}{until} ({})", finding.title, saved.status.replace('_', " "), finding.repo);
    Exit::Ok
}
