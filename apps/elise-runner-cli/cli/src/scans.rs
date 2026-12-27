use crate::access;
use crate::commands;
use crate::json;
use crate::repos::{day, print_table};
use crate::results::verify_only_line;
use crate::shape::{self, Names, Shape};
use crate::store::Store;
use crate::Exit;
use elise_runner_core::cli_scans::{self, ScanDetail, Spend, StartedBy, Summary, TraceEntry};
use elise_runner_core::engine_client::{Denied, EngineClient, Scope};
use elise_runner_core::scan;
use elise_runner_core::scan_ref::{self, ScanRow};
use elise_runner_core::scan_start::{self, Partial};
use elise_runner_core::start_hint;
use serde_json::{json, Value};

const LIST_LIMIT: usize = 100;

fn money(usd: f64) -> String {
    format!("${usd:.2}")
}

fn duration(ms: u64) -> String {
    let seconds = ms / 1000;
    match (seconds / 3600, seconds / 60 % 60) {
        (0, 0) => format!("{seconds}s"),
        (0, minutes) => format!("{minutes}m {:02}s", seconds % 60),
        (hours, minutes) => format!("{hours}h {minutes:02}m"),
    }
}

fn scan_row_json(scan: &ScanRow) -> Value {
    let mut shown = json!({
        "id": scan.scan_id,
        "repo": scan.repo,
        "repoId": scan.repo_id,
        "branch": scan.branch,
        "status": scan.status,
        "profile": scan.profile,
        "createdAt": scan.created_at,
        "finishedAt": scan.finished_at,
        "startedBy": scan.started_by.as_ref().map(|by| json!({ "name": by.name })),
        "startChannel": scan.start_channel,
    });
    if scan.is_diff() {
        shown["kind"] = json!("diff");
    }
    shown
}

const NO_NAME: &str = "a team member";

fn starter_name(by: Option<&StartedBy>) -> &str {
    by.and_then(|by| by.name.as_deref()).unwrap_or(NO_NAME)
}

fn starter_in_list(channel: Option<&str>, by: Option<&StartedBy>) -> String {
    match channel {
        None => "-".to_string(),
        Some("pull_request") => "a pull request".to_string(),
        Some("dashboard" | "cli") => starter_name(by).to_string(),
        Some(other) => format!("{}, from {other}", starter_name(by)),
    }
}

fn starter_in_detail(scan: &ScanDetail) -> Option<String> {
    let channel = scan.start_channel.as_deref()?;
    let by = scan.started_by.as_ref();
    Some(match channel {
        "pull_request" => {
            let owner = scan.runner.as_ref().and_then(|runner| runner.owner_name.as_deref()).unwrap_or(NO_NAME);
            format!("a pull request, on {owner}'s Runner")
        }
        "dashboard" => format!("{}, from the dashboard", starter_name(by)),
        "cli" => format!("{}, from the CLI", starter_name(by)),
        other => format!("{}, from {other}", starter_name(by)),
    })
}

pub const SCAN_NAMES: Names = Names {
    all: &["id", "repo", "repoId", "branch", "status", "profile", "createdAt", "finishedAt", "startedBy", "startChannel", "kind"],
    short: &["id", "repo", "branch", "status", "createdAt"],
};

pub async fn scans(store: &Store, repo: Option<&str>, shape: &Shape, json: bool) -> Exit {
    let client = match access::client(store, Scope::Read, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let target = match repo {
        Some(text) => match access::repo(&client, text, json).await {
            Ok(target) => Some(target),
            Err(exit) => return exit,
        },
        None => None,
    };
    let mut listed = match scan_ref::list_scans(&client, target.as_ref().map(|target| target.repo.id.as_str()), LIST_LIMIT).await {
        Ok(listed) => listed,
        Err(why) => return access::denied(json, why),
    };
    let cut = shape.cut(&mut listed);
    if json {
        let shown: Vec<Value> = listed.iter().map(|scan| shape.pick(scan_row_json(scan))).collect();
        return json::emit(Exit::Ok, shape::with_cut(json!({ "scans": shown }), cut), None);
    }
    if listed.is_empty() {
        println!("No Scans yet.");
        return Exit::Ok;
    }
    let any_diff = listed.iter().any(ScanRow::is_diff);
    let mut head = vec!["SCAN", "REPO", "BRANCH", "PROFILE", "STATUS", "STARTED"];
    let any_starter = listed.iter().any(|scan| scan.start_channel.is_some());
    if any_starter {
        head.push("STARTED BY");
    }
    if any_diff {
        head.push("KIND");
    }
    let mut rows = vec![head.into_iter().map(String::from).collect::<Vec<_>>()];
    for scan in &listed {
        let mut row = vec![
            scan.scan_id.clone(),
            scan.repo.clone(),
            scan.branch.clone().unwrap_or_else(|| "-".to_string()),
            scan.profile.clone().unwrap_or_else(|| "-".to_string()),
            scan.status.clone(),
            day(&scan.created_at).to_string(),
        ];
        if any_starter {
            row.push(starter_in_list(scan.start_channel.as_deref(), scan.started_by.as_ref()));
        }
        if any_diff {
            row.push(if scan.is_diff() { "diff Scan" } else { "-" }.to_string());
        }
        rows.push(row);
    }
    print_table(&rows);
    Exit::Ok
}

fn spend_json(spend: &Spend) -> Value {
    let phases: Vec<Value> = spend
        .phases
        .iter()
        .flatten()
        .map(|phase| json!({ "phase": phase.phase, "costUsd": phase.cost_usd, "durationMs": phase.duration_ms }))
        .collect();
    json!({
        "costUsd": spend.cost_usd,
        "inputTokens": spend.input_tokens,
        "outputTokens": spend.output_tokens,
        "cacheReadTokens": spend.cache_read_tokens,
        "cacheWriteTokens": spend.cache_write_tokens,
        "turns": spend.turns,
        "durationMs": spend.duration_ms,
        "phases": phases,
    })
}

fn summary_json(summary: &Summary) -> Value {
    json!({
        "total": summary.total,
        "severity": {
            "critical": summary.severity.critical,
            "high": summary.severity.high,
            "medium": summary.severity.medium,
            "low": summary.severity.low,
            "informational": summary.severity.informational,
        },
        "needsValidation": summary.needs_validation,
        "new": summary.new,
        "carried": summary.carried,
    })
}

fn detail_json(scan: &ScanDetail) -> Value {
    let mut shown = json!({
        "id": scan.scan_id,
        "repo": scan.repo,
        "repoId": scan.repo_id,
        "branch": scan.branch,
        "commit": scan.commit_sha,
        "status": scan.status,
        "step": scan.step,
        "profile": scan.profile,
        "profileMet": scan.profile_met,
        "model": scan.model,
        "effort": scan.effort,
        "budgetUsd": scan.max_budget_usd,
        "createdAt": scan.created_at,
        "updatedAt": scan.updated_at,
        "finishedAt": scan.finished_at,
        "error": scan.error,
        "failureCode": scan.failure_code,
        "runner": scan.runner.as_ref().map(|runner| json!({ "id": runner.id, "name": runner.name, "ownerName": runner.owner_name })),
        "startedBy": scan.started_by.as_ref().map(|by| json!({ "name": by.name })),
        "startChannel": scan.start_channel,
        "resumes": scan.resumes_scan_id,
        "resumedBy": scan.resumed_by_scan_id,
    });
    if scan.verify_only {
        shown["verifyOnly"] = json!(true);
    }
    if scan.kind.as_deref() == Some("diff") {
        shown["kind"] = json!("diff");
    }
    shown
}

fn print_detail(scan: &ScanDetail) {
    println!("Scan {}  {}", scan.scan_id, scan.status);
    if scan.kind.as_deref() == Some("diff") {
        println!("Kind: diff Scan (checks one pull request; adds nothing to a branch or the Verdict)");
    }
    let commit = scan.commit_sha.as_deref().map(|commit| format!("  at {}", commit.get(..7).unwrap_or(commit))).unwrap_or_default();
    println!("Repo: {}  branch {}{commit}", scan.repo, scan.branch.as_deref().unwrap_or("none"));
    let model = match scan.status.as_str() {
        "queued" | "running" => "not reported yet",
        _ => &scan.model,
    };
    println!("Profile: {}  model {model}  effort {}  cap {}", scan.profile, scan.effort, money(scan.max_budget_usd));
    if let Some(runner) = &scan.runner {
        println!("Runner: {}", runner.name);
    }
    if let Some(step) = &scan.step {
        println!("Step: {step}");
    }
    if let Some(starter) = starter_in_detail(scan) {
        println!("Started by: {starter}");
    }
    println!("Started: {}", scan.created_at);
    if let Some(finished) = &scan.finished_at {
        println!("Finished: {finished}");
    }
    if let Some(spend) = &scan.usage {
        let turns = spend.turns.map(|turns| format!(", {turns} turns")).unwrap_or_default();
        let took = spend.duration_ms.map(|ms| format!(", {}", duration(ms))).unwrap_or_default();
        println!("Cost: {}{turns}{took}", money(spend.cost_usd));
        for phase in spend.phases.iter().flatten() {
            println!("  {}  {}", phase.phase, money(phase.cost_usd));
        }
    }
    if scan.verify_only {
        println!("{}", verify_only_line(&scan.scan_id));
    }
    if let Some(summary) = &scan.summary {
        let severity = &summary.severity;
        println!(
            "Findings: {} (critical {}, high {}, medium {}, low {}, informational {}), {} need validation",
            summary.total,
            severity.critical,
            severity.high,
            severity.medium,
            severity.low,
            severity.informational,
            summary.needs_validation
        );
    }
    if let Some(earlier) = &scan.resumes_scan_id {
        println!("Resumes Scan {earlier}");
    }
    if let Some(later) = &scan.resumed_by_scan_id {
        println!("Resumed by Scan {later}");
    }
    if let Some(error) = &scan.error {
        println!("Error: {error}");
    }
}

async fn read_scan(client: &EngineClient<'_>, text: &str, json: bool) -> Result<ScanDetail, Exit> {
    let row = access::scan(client, text, None, json).await?;
    cli_scans::get_scan(client, &row.scan_id).await.map_err(|why| access::denied(json, why))
}

pub async fn show(store: &Store, text: &str, json: bool) -> Exit {
    let client = match access::client(store, Scope::Read, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let scan = match read_scan(&client, text, json).await {
        Ok(scan) => scan,
        Err(exit) => return exit,
    };
    let report_listed = scan.files.as_ref().is_some_and(|files| files.iter().any(|name| name == "REPORT.md"));
    let partial = match scan.status.as_str() {
        "succeeded" => scan_start::partial_of(&client, &scan.scan_id, scan.partial, report_listed).await,
        _ => Partial::No,
    };
    if json {
        let mut shown = detail_json(&scan);
        shown["partial"] = json!(partial.flag());
        shown["partialReason"] = json!(partial.reason());
        shown["workFolder"] = json!(scan::work_folder(&scan.scan_id));
        let fields = json!({
            "scan": shown,
            "cost": scan.usage.as_ref().map(spend_json),
            "summary": scan.summary.as_ref().map(summary_json),
        });
        return json::emit(Exit::Ok, fields, None);
    }
    print_detail(&scan);
    if let Some(line) = partial.line() {
        println!("{line}");
    }
    if let Some(work) = scan::work_folder(&scan.scan_id) {
        println!("Work folder: {}", work.display());
    }
    Exit::Ok
}

struct PhaseTotal<'a> {
    phase: Option<&'a str>,
    count: u64,
    started_at: &'a str,
    ended_at: &'a str,
    labels: Vec<(&'a str, u64)>,
}

fn phase_totals(entries: &[TraceEntry]) -> Vec<PhaseTotal<'_>> {
    let mut totals: Vec<PhaseTotal<'_>> = Vec::new();
    for entry in entries {
        let phase = entry.phase.as_deref();
        let at = totals.iter().position(|total| total.phase == phase).unwrap_or_else(|| {
            totals.push(PhaseTotal { phase, count: 0, started_at: &entry.started_at, ended_at: &entry.ended_at, labels: Vec::new() });
            totals.len() - 1
        });
        let total = &mut totals[at];
        total.count += entry.count;
        total.started_at = total.started_at.min(entry.started_at.as_str());
        total.ended_at = total.ended_at.max(entry.ended_at.as_str());
        match total.labels.iter_mut().find(|(label, _)| *label == entry.label) {
            Some((_, count)) => *count += entry.count,
            None => total.labels.push((&entry.label, entry.count)),
        }
    }
    totals
}

fn phase_json(total: &PhaseTotal<'_>) -> Value {
    let labels: serde_json::Map<String, Value> = total.labels.iter().map(|(label, count)| (label.to_string(), json!(count))).collect();
    json!({ "phase": total.phase, "count": total.count, "startedAt": total.started_at, "endedAt": total.ended_at, "labels": labels })
}

fn print_totals(entries: &[TraceEntry]) {
    let mut rows = vec![["PHASE", "COUNT", "STARTED", "ENDED", "LABELS"].map(String::from).to_vec()];
    for total in phase_totals(entries) {
        let labels: Vec<String> = total.labels.iter().map(|(label, count)| format!("{label} {count}")).collect();
        rows.push(vec![
            total.phase.unwrap_or("-").to_string(),
            total.count.to_string(),
            total.started_at.to_string(),
            total.ended_at.to_string(),
            labels.join(", "),
        ]);
    }
    print_table(&rows);
}

fn print_entries(entries: &[TraceEntry]) {
    let mut rows = vec![["PHASE", "LABEL", "COUNT", "STARTED", "ENDED"].map(String::from).to_vec()];
    for entry in entries {
        rows.push(vec![
            entry.phase.clone().unwrap_or_else(|| "-".to_string()),
            entry.label.clone(),
            entry.count.to_string(),
            entry.started_at.clone(),
            entry.ended_at.clone(),
        ]);
    }
    print_table(&rows);
}

pub async fn trace(store: &Store, text: &str, summary: bool, json: bool) -> Exit {
    let client = match access::client(store, Scope::Read, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let row = match access::scan(&client, text, None, json).await {
        Ok(row) => row,
        Err(exit) => return exit,
    };
    let trace = match cli_scans::get_trace(&client, &row.scan_id).await {
        Ok(trace) => trace,
        Err(why) => return access::denied(json, why),
    };
    if json {
        let entries: Vec<Value> = trace
            .entries
            .iter()
            .map(|entry| {
                json!({
                    "id": entry.id,
                    "label": entry.label,
                    "phase": entry.phase,
                    "startedAt": entry.started_at,
                    "endedAt": entry.ended_at,
                    "count": entry.count,
                })
            })
            .collect();
        let mut fields = json!({ "scanId": row.scan_id, "entries": entries, "candidateFindings": trace.candidate_findings });
        if summary {
            fields["phases"] = phase_totals(&trace.entries).iter().map(phase_json).collect();
        }
        return json::emit(Exit::Ok, fields, None);
    }
    if trace.entries.is_empty() {
        println!("Scan {} has no Trace yet.", row.scan_id);
        return Exit::Ok;
    }
    if summary {
        print_totals(&trace.entries);
    } else {
        print_entries(&trace.entries);
    }
    if let Some(found) = trace.candidate_findings {
        println!("Candidate findings so far: {found}");
    }
    Exit::Ok
}

pub async fn stop(store: &Store, text: &str, json: bool) -> Exit {
    let client = match access::client(store, Scope::Start, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let row = match access::scan(&client, text, None, json).await {
        Ok(row) => row,
        Err(exit) => return exit,
    };
    let stopped = match cli_scans::stop(&client, &row.scan_id).await {
        Ok(stopped) => stopped,
        Err(why) => return access::denied(json, why),
    };
    json::say(json, &format!("Scan {} is {}.", stopped.scan_id, stopped.status));
    if json {
        return json::emit(Exit::Ok, json!({ "scanId": stopped.scan_id, "status": stopped.status, "repo": stopped.repo }), None);
    }
    Exit::Ok
}

pub async fn resume(store: &Store, text: &str, json: bool) -> Exit {
    let client = match EngineClient::open(store.access.tokens(), store.access.is_read_only(), Scope::Start) {
        Ok(client) => client,
        Err(Denied::NoAccess) => return commands::resume(text, json),
        Err(why) => return access::denied(json, why),
    };
    let row = match access::scan(&client, text, None, json).await {
        Ok(row) => row,
        Err(exit) => return exit,
    };
    if scan::work_folder(&row.scan_id).is_some() {
        if let Err(why) = scan::check_kept(&row.scan_id) {
            return commands::fail(json, Exit::Error, "not_resumable", &why, "elise scan");
        }
    }
    let queued = match cli_scans::resume(&client, &row.scan_id, &start_hint::here(env!("CARGO_PKG_VERSION"), json)).await {
        Ok(queued) => queued,
        Err(why) => return access::denied(json, why),
    };
    let kept = scan::check_kept(&row.scan_id);
    let (resumable, phases) = match &kept {
        Ok(done) => (true, done.clone()),
        Err(_) => (false, Vec::new()),
    };
    let local = match &kept {
        Ok(done) if done.is_empty() => "This computer's work folder holds no finished Phase yet and can be resumed.".to_string(),
        Ok(done) => format!("This computer's work folder holds the finished Phases {} and can be resumed.", done.join(", ")),
        Err(_) => "This computer holds no work folder that can be resumed; the Runner that ran it carries on from its own.".to_string(),
    };
    json::say(
        json,
        &format!(
            "Started a resume of Scan {} as Scan {} ({}). {local} `elise run` on that Runner claims it.",
            row.scan_id, queued.scan_id, queued.status
        ),
    );
    if json {
        let fields = json!({
            "scanId": row.scan_id,
            "resumable": resumable,
            "phases": phases,
            "started": true,
            "newScanId": queued.scan_id,
            "status": queued.status,
        });
        return json::emit(Exit::Ok, fields, None);
    }
    Exit::Ok
}
