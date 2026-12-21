use crate::access;
use crate::commands::fail;
use crate::json;
use crate::rail;
use crate::repos::{print_table, print_verdict_advice};
use crate::results_args::{Request, SEVERITIES};
use crate::shape::{self, Names, Shape};
use crate::store::Store;
use crate::Exit;
use elise_runner_core::attack_path;
use elise_runner_core::cli_repos;
use elise_runner_core::cli_results::{self, Filter, FindingRow, LatestScan, ScanDetail, SeverityCounts, Summary};
use elise_runner_core::engine_client::{Denied, EngineClient, Scope};
use elise_runner_core::scan_start::{self, Partial};
use serde_json::{json, Map, Value};
use std::io::{IsTerminal, Write};
use std::path::PathBuf;

const TOP_FINDINGS: usize = 5;
const SEARCH_INCOMPLETE: &str = "The search was not complete: this Scan did not do the standard work or left part of the code unreviewed. No findings here is not a clean result. Run the Scan again.";
const NO_FINDINGS: &str = "No findings recorded. That is not proof the code is safe: it only covers what the review looked at.";
pub(crate) const VERIFY_ONLY: &str = "Fix check: it did not look for new problems.";

pub(crate) fn verify_only_line(scan_id: &str) -> String {
    format!("{VERIFY_ONLY} `elise diff {scan_id}` shows each answer.")
}

pub async fn run(store: &Store, request: Request) -> Exit {
    match request {
        Request::Report { scan, full, json } => report(store, &scan, full, json).await,
        Request::Findings { scan, repo, severity, status, open, summary, shape, json } => {
            let filter = Filter { repo: None, severity, status };
            findings(store, scan.as_deref(), repo.as_deref(), filter, Mode { open: open || summary, summary }, &shape, json).await
        }
        Request::Finding { finding, repo, json } => one_finding(store, &finding, repo.as_deref(), json).await,
        Request::Files { scan, json } => files(store, &scan, json).await,
        Request::FilesGet { scan, name, out, json } => files_get(store, &scan, &name, out.as_deref(), json).await,
        Request::Diff { scan, json } => diff(store, &scan, json).await,
        Request::Verdict { repo, commit, json } => verdict(store, &repo, commit.as_deref(), json).await,
    }
}

fn short(commit: &str) -> &str {
    commit.get(..7).unwrap_or(commit)
}

fn place(file: Option<&str>, line: Option<i64>) -> String {
    match (file, line) {
        (Some(file), Some(line)) => format!("{file}:{line}"),
        (Some(file), None) => file.to_string(),
        _ => "-".to_string(),
    }
}

fn status_text(status: &str) -> String {
    status.replace('_', " ")
}

pub const FINDING_NAMES: Names = Names {
    all: &[
        "scanId",
        "repo",
        "fingerprint",
        "status",
        "severity",
        "title",
        "class",
        "file",
        "line",
        "actor",
        "impact",
        "evidence",
        "fix",
        "needs",
        "statusReusedFrom",
        "triage",
        "earlierDecision",
        "needsLogin",
        "estimatedSeverity",
        "missingRepo",
        "crossCheck",
        "open",
        "latestScan",
    ],
    short: &["fingerprint", "severity", "title", "file", "line", "status", "open"],
};

fn finding_json(finding: &FindingRow) -> Value {
    let mut shown = finding_fields(finding);
    if let Some(earlier) = &finding.earlier_decision {
        shown["earlierDecision"] = json!(earlier);
    }
    if let Some(needs_login) = finding.needs_login {
        shown["needsLogin"] = json!(needs_login);
    }
    if let Some(estimate) = &finding.estimated_severity {
        shown["estimatedSeverity"] = json!(estimate);
    }
    if let Some(missing) = &finding.missing_repo {
        shown["missingRepo"] = json!(missing);
    }
    if let Some(scan_id) = &finding.status_reused_from {
        shown["statusReusedFrom"] = json!(scan_id);
    }
    shown
}

fn finding_fields(finding: &FindingRow) -> Value {
    json!({
        "scanId": finding.scan_id,
        "repo": finding.repo,
        "fingerprint": finding.fingerprint,
        "status": finding.status,
        "severity": finding.severity,
        "title": finding.title,
        "class": finding.class,
        "file": finding.file,
        "line": finding.line,
        "actor": finding.actor,
        "impact": finding.impact,
        "evidence": finding.evidence,
        "fix": finding.fix,
        "needs": finding.needs,
        "triage": finding.triage.as_ref().map(|triage| json!({ "status": triage.status, "note": triage.note })),
        "crossCheck": finding.cross_check.as_ref().map(|check| {
            json!({
                "verdict": check.verdict.in_the_closed_set(),
                "citations": check.citations,
                "note": check.note,
                "commits": check.commits,
                "repos": check.repos,
                "outOfDate": check.out_of_date,
            })
        }),
        "open": finding.open,
        "latestScan": finding.latest_scan,
    })
}

fn not_seen(finding: &FindingRow) -> Option<&'static str> {
    match finding.latest_scan {
        Some(LatestScan::CheckedNotFound) => Some("checked, not found"),
        Some(LatestScan::NotRechecked) => Some("not re-checked"),
        Some(LatestScan::Unknown) => Some("unknown, update elise"),
        Some(LatestScan::Seen) | None => None,
    }
}

fn counts_text(counts: &SeverityCounts) -> String {
    format!(
        "critical {}, high {}, medium {}, low {}, informational {}",
        counts.critical, counts.high, counts.medium, counts.low, counts.informational
    )
}

fn summary_json(summary: &Summary, computed: bool) -> Value {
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
        "new": if computed { Value::Null } else { json!(summary.new) },
        "carried": if computed { Value::Null } else { json!(summary.carried) },
    })
}

fn summary_of(findings: &[FindingRow]) -> Summary {
    let mut counts = SeverityCounts::default();
    let kept: Vec<&FindingRow> = findings.iter().filter(|finding| finding.status != "rejected").collect();
    for finding in &kept {
        match finding.severity.as_deref() {
            Some("critical") => counts.critical += 1,
            Some("high") => counts.high += 1,
            Some("medium") => counts.medium += 1,
            Some("low") => counts.low += 1,
            Some("informational") => counts.informational += 1,
            _ => {}
        }
    }
    let needs_validation = kept.iter().filter(|finding| finding.status == "needs_validation").count() as u64;
    Summary { total: kept.len() as u64, severity: counts, needs_validation, new: 0, carried: 0 }
}

fn finding_row(finding: &FindingRow, with_repo: bool, with_latest: bool) -> Vec<String> {
    let mut row = vec![
        finding.severity.clone().unwrap_or_else(|| "-".to_string()),
        status_text(&finding.status),
        finding.title.clone(),
        place(finding.file.as_deref(), finding.line),
    ];
    if with_repo {
        row.push(finding.repo.clone());
    }
    row.push(finding.triage.as_ref().map(|triage| status_text(&triage.status)).unwrap_or_default());
    if with_latest {
        row.push(not_seen(finding).unwrap_or_default().to_string());
    }
    row.push(finding.fingerprint.as_deref().and_then(|fingerprint| fingerprint.get(..8)).unwrap_or_default().to_string());
    row
}

fn print_findings(findings: &[FindingRow], with_repo: bool) {
    let mut header = vec!["SEVERITY", "STATUS", "TITLE", "LOCATION"];
    if with_repo {
        header.push("REPO");
    }
    header.push("DECISION");
    let with_latest = findings.iter().any(|finding| not_seen(finding).is_some());
    if with_latest {
        header.push("LATEST SCAN");
    }
    header.push("ID");
    let mut rows = vec![header.into_iter().map(String::from).collect::<Vec<String>>()];
    rows.extend(findings.iter().map(|finding| finding_row(finding, with_repo, with_latest)));
    print_table(&rows);
}

fn text_of(value: &Value, key: &str) -> String {
    value.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn list_of<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value.get(key).and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default()
}

fn problem_line(problem: &Value) -> String {
    let severity = problem.get("severity").and_then(Value::as_str).unwrap_or("-");
    let line = problem.get("line").and_then(Value::as_i64);
    let file = problem.get("file").and_then(Value::as_str);
    format!("  {severity}  {}  {}", text_of(problem, "title"), place(file, line))
}

fn print_verdict(branch: Option<&str>, verdict: &Value) {
    let commit = text_of(verdict, "commit");
    match branch {
        Some(branch) => println!("Verdict on {branch} at {}: {}", short(&commit), text_of(verdict, "verdict")),
        None => println!("Verdict at {}: {}", short(&commit), text_of(verdict, "verdict")),
    }
    print_verdict_advice(&text_of(verdict, "verdict"));
    for reason in list_of(verdict, "reasons") {
        println!("  {}", text_of(reason, "message"));
    }
    let scans = &verdict["scans"];
    if let (Some(counted), Some(required)) = (scans["counted"].as_f64(), scans["required"].as_f64()) {
        println!("Scans counted: {counted} of {required} needed");
    }
    let counts = &verdict["counts"];
    let count = |key: &str| counts.get(key).and_then(Value::as_u64).unwrap_or(0);
    println!(
        "Open problems by severity: critical {}, high {}, medium {}, low {}, informational {}; {} need a person to check by hand",
        count("critical"),
        count("high"),
        count("medium"),
        count("low"),
        count("informational"),
        count("needsValidation")
    );
    for (key, heading) in [("open", "Open problems"), ("accepted", "Accepted risks"), ("dismissed", "Dismissed")] {
        let items = list_of(verdict, key);
        if items.is_empty() {
            continue;
        }
        println!("{heading} ({}):", items.len());
        for item in items {
            println!("{}", problem_line(item));
        }
    }
}

async fn detail_of(client: &EngineClient<'_>, text: &str, repo: Option<&cli_repos::RepoRow>, json: bool) -> Result<ScanDetail, Exit> {
    let row = access::scan(client, text, repo, json).await?;
    cli_results::scan_detail(client, &row.scan_id).await.map_err(|why| access::denied(json, why))
}

fn has_findings(detail: &ScanDetail) -> bool {
    !detail.verify_only
        && detail.status == "succeeded"
        && (detail.summary.is_some() || detail.files.as_ref().is_some_and(|files| files.iter().any(|name| name == "findings.json")))
}

async fn report(store: &Store, text: &str, full: bool, json: bool) -> Exit {
    let client = match access::client(store, Scope::Read, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let detail = match detail_of(&client, text, None, json).await {
        Ok(detail) => detail,
        Err(exit) => return exit,
    };
    let report_listed = detail.files.as_ref().is_some_and(|files| files.iter().any(|name| name == "REPORT.md"));
    let markdown = if full {
        match cli_results::scan_file(&client, &detail.scan_id, "REPORT.md").await {
            Ok(bytes) => Some(String::from_utf8_lossy(&bytes).into_owned()),
            Err(Denied::NotFound(_)) => {
                let why = if report_listed { "REPORT.md is no longer stored" } else { "it kept no report" };
                let message = format!("Scan {} has no REPORT.md: {why}.", detail.scan_id);
                return fail(json, Exit::Error, "no_report", &message, "elise files");
            }
            Err(why) => return access::denied(json, why),
        }
    } else {
        None
    };
    let mut findings = if has_findings(&detail) {
        match cli_results::findings_of_scan(&client, &detail).await {
            Ok(findings) => findings,
            Err(why) => return access::denied(json, why),
        }
    } else {
        Vec::new()
    };
    cli_results::sort_worst_first(&mut findings);
    let partial = match detail.status.as_str() {
        "succeeded" => scan_start::partial_of(&client, &detail.scan_id, detail.partial, report_listed).await,
        _ => Partial::No,
    };
    let verdict = match (&detail.commit_sha, detail.status.as_str()) {
        (Some(commit), "succeeded") if !detail.verify_only => match cli_results::verdict(&client, &detail.repo_id, commit).await {
            Ok(verdict) => Some(verdict),
            Err(Denied::NotFound(_)) => None,
            Err(why) => return access::denied(json, why),
        },
        _ => None,
    };
    let summary = match (&detail.summary, has_findings(&detail)) {
        (Some(summary), _) => Some((summary_json(summary, false), summary.clone())),
        (None, true) => {
            let computed = summary_of(&findings);
            Some((summary_json(&computed, true), computed))
        }
        (None, false) => None,
    };
    let top: Vec<&FindingRow> = findings.iter().filter(|finding| finding.status != "rejected").take(TOP_FINDINGS).collect();
    if json {
        let mut fields = json!({
            "scan": {
                "id": detail.scan_id,
                "repo": detail.repo,
                "repoId": detail.repo_id,
                "branch": detail.branch,
                "status": detail.status,
                "profile": detail.profile,
                "profileMet": detail.profile_met,
                "commit": detail.commit_sha,
                "createdAt": detail.created_at,
                "finishedAt": detail.finished_at,
                "costUsd": detail.usage.as_ref().map(|usage| usage.cost_usd),
                "runner": detail.runner.as_ref().map(|runner| runner.name.clone()),
                "error": detail.error,
                "partial": partial.flag(),
                "partialReason": partial.reason(),
            },
            "summary": summary.as_ref().map(|(shown, _)| shown.clone()),
            "verdict": verdict,
            "topFindings": top.iter().map(|finding| finding_json(finding)).collect::<Vec<Value>>(),
        });
        if detail.verify_only {
            fields["scan"]["verifyOnly"] = json!(true);
        }
        if let Some(markdown) = markdown {
            fields["reportMarkdown"] = json!(markdown);
        }
        return json::emit(Exit::Ok, fields, None);
    }
    if let Some(markdown) = markdown {
        print!("{markdown}");
        if !markdown.ends_with('\n') {
            println!();
        }
        return Exit::Ok;
    }
    println!("{}  {}  Scan {}", detail.repo, detail.branch.as_deref().unwrap_or("-"), detail.scan_id);
    let mut line = format!("Status: {}", detail.status);
    if let Some(profile) = &detail.profile {
        line.push_str(&format!("  Profile: {profile}"));
    }
    if let Some(commit) = &detail.commit_sha {
        line.push_str(&format!("  Commit: {}", short(commit)));
    }
    println!("{line}");
    if let Some(line) = partial.line() {
        println!("{line}");
    }
    if let Some(error) = &detail.error {
        println!("Error: {error}");
    }
    if let Some(usage) = &detail.usage {
        let ran = detail.runner.as_ref().map(|runner| format!(" It ran on {}, so nothing was billed.", runner.name)).unwrap_or_default();
        println!("Cost: ${:.2}, estimated at list price.{ran}", usage.cost_usd);
    }
    if let Some((_, summary)) = &summary {
        let noun = if summary.total == 1 { "finding" } else { "findings" };
        println!("Findings: {} {noun} ({})", summary.total, counts_text(&summary.severity));
        println!(
            "  {} confirmed by the Scan, {} need a person to check by hand",
            summary.total.saturating_sub(summary.needs_validation),
            summary.needs_validation
        );
        if detail.summary.is_some() {
            let same = cli_results::scan_diff(&client, &detail.scan_id).await.is_ok_and(|diff| same_commit(&diff));
            let added = if same { "found for the first time" } else { "new" };
            println!("  {} {added}, {} carried over from earlier Scans and seen again", summary.new, summary.carried);
        }
    }
    match &verdict {
        Some(verdict) => print_verdict(None, verdict),
        None if detail.verify_only => println!("{}", verify_only_line(&detail.scan_id)),
        None if detail.status == "succeeded" => println!("Verdict: none for this commit"),
        None => {}
    }
    if detail.profile_met.as_deref() == Some("none") {
        println!("{SEARCH_INCOMPLETE}");
    } else if summary.as_ref().is_some_and(|(_, summary)| summary.total == 0) {
        println!("{NO_FINDINGS}");
    }
    if !top.is_empty() {
        println!("Top findings:");
        let owned: Vec<FindingRow> = top.into_iter().cloned().collect();
        print_findings(&owned, false);
        println!("`elise findings --scan {}` lists them all; `elise report {} --full` prints REPORT.md.", detail.scan_id, detail.scan_id);
    }
    Exit::Ok
}

struct Mode {
    open: bool,
    summary: bool,
}

const UNRATED: &str = "unrated";

struct OpenSummary {
    by_severity: Vec<(&'static str, usize)>,
    not_seen: usize,
    repos: usize,
}

impl OpenSummary {
    fn of(open: &[FindingRow]) -> Self {
        let mut by_severity: Vec<(&'static str, usize)> = SEVERITIES.iter().copied().chain([UNRATED]).map(|name| (name, 0)).collect();
        for finding in open {
            let name = finding.severity.as_deref().unwrap_or(UNRATED);
            let at = by_severity.iter().position(|(known, _)| *known == name).unwrap_or(by_severity.len() - 1);
            by_severity[at].1 += 1;
        }
        let repos = open.iter().map(|finding| finding.repo.as_str()).collect::<std::collections::HashSet<_>>().len();
        OpenSummary { by_severity, not_seen: not_seen_count(open), repos }
    }

    fn json(&self) -> Value {
        let open: Map<String, Value> = self.by_severity.iter().map(|(name, count)| (name.to_string(), json!(count))).collect();
        json!({ "open": open, "notSeen": self.not_seen, "repos": self.repos })
    }

    fn print(&self) {
        let total: usize = self.by_severity.iter().map(|(_, count)| count).sum();
        let repos = self.repos;
        println!(
            "{total} open in {repos} {}, {} of them not seen by the latest Scan.",
            if repos == 1 { "repo" } else { "repos" },
            self.not_seen
        );
        let counts: Vec<String> = self.by_severity.iter().map(|(name, count)| format!("{name} {count}")).collect();
        println!("{}", counts.join(", "));
    }
}

fn not_seen_count<'a>(found: impl IntoIterator<Item = &'a FindingRow>) -> usize {
    found.into_iter().filter(|finding| not_seen(finding).is_some()).count()
}

async fn findings(store: &Store, scan: Option<&str>, repo: Option<&str>, filter: Filter, mode: Mode, shape: &Shape, json: bool) -> Exit {
    let Mode { open, summary } = mode;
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
    let scan_id;
    let mut scanned = None;
    let mut cut = false;
    let mut found = match scan {
        Some(text) => {
            let detail = match detail_of(&client, text, target.as_ref().map(|target| &target.repo), json).await {
                Ok(detail) => detail,
                Err(exit) => return exit,
            };
            if detail.verify_only {
                if json {
                    let fields = json!({ "scanId": detail.scan_id, "scanned": null, "cut": false, "findings": [], "verifyOnly": true });
                    return json::emit(Exit::Ok, fields, None);
                }
                println!("{}", verify_only_line(&detail.scan_id));
                return Exit::Ok;
            }
            scan_id = Some(detail.scan_id.clone());
            match cli_results::findings_of_scan(&client, &detail).await {
                Ok(found) => found.into_iter().filter(|finding| filter.keeps(finding)).collect(),
                Err(why) => return access::denied(json, why),
            }
        }
        None => {
            scan_id = None;
            let filter = Filter { repo: target.as_ref().map(|target| target.repo.url.clone()), ..filter };
            match cli_results::branch_findings(&client, &filter).await {
                Ok(listed) => {
                    scanned = listed.scanned;
                    cut = listed.cut;
                    listed.findings
                }
                Err(why) => return access::denied(json, why),
            }
        }
    };
    if open {
        if cut {
            let message = format!(
                "There are more than {} Findings, so the list is cut and `--open` is refused. Narrow it with `--repo` or `--severity`.",
                cli_results::MAX_LISTED
            );
            return fail(json, Exit::Error, "list_cut", &message, "elise findings --open --repo <repo>");
        }
        if found.iter().any(|finding| finding.open.is_none()) {
            let message = "This Elise does not say which Findings are open, so `--open` is refused. `elise findings` lists them all.";
            return fail(json, Exit::Error, "open_unknown", message, "elise findings");
        }
        found.retain(|finding| finding.open == Some(true));
    }
    if summary {
        let counted = OpenSummary::of(&found);
        if json {
            return json::emit(Exit::Ok, json!({ "summary": counted.json() }), None);
        }
        counted.print();
        return Exit::Ok;
    }
    cli_results::sort_worst_first(&mut found);
    let open_line = open_count_line(&found);
    let shaped = shape.cut(&mut found);
    if json {
        let listed: Vec<Value> = found.iter().map(|finding| shape.pick(finding_json(finding))).collect();
        let fields = json!({ "scanId": scan_id, "scanned": scanned, "cut": cut, "findings": listed });
        return json::emit(Exit::Ok, shape::with_cut(fields, shaped), None);
    }
    if found.is_empty() {
        if scanned == Some(false) {
            let whose = target.as_ref().map_or("no repo has".to_string(), |target| format!("{} has no", target.repo.url));
            let none = if target.is_some() { "successful Scan" } else { "a successful Scan" };
            println!("No Scan to read: {whose} {none} of its default branch.");
            println!("`elise scans` lists the Scans, `elise findings --scan <id>` reads one, and `elise scan <repo>` starts one.");
        } else if open {
            println!("No open findings. That is not proof the code is safe: it only covers what the review looked at.");
        } else {
            println!("{NO_FINDINGS}");
        }
        return Exit::Ok;
    }
    print_findings(&found, scan_id.is_none());
    if cut {
        println!("The list is cut at {} Findings. Narrow it with `--repo` or `--severity`.", cli_results::MAX_LISTED);
    } else if let Some(line) = open_line {
        println!("{line}");
    }
    Exit::Ok
}

async fn one_finding(store: &Store, prefix: &str, repo: Option<&str>, json: bool) -> Exit {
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
    let filter = Filter { repo: target.map(|target| target.repo.url), ..Filter::default() };
    let listed = match cli_results::findings_of_branches(&client, &filter).await {
        Ok(listed) => listed,
        Err(why) => return access::denied(json, why),
    };
    let finding = match crate::triage::matching(&listed, prefix, None).as_slice() {
        [] => {
            let message = format!("No finding of this Account has a fingerprint starting `{prefix}`. `elise findings --json` lists them.");
            return fail(json, Exit::Error, "not_found", &message, "elise findings");
        }
        [one] => *one,
        many => return crate::triage::ambiguous(json, prefix, many, "Add `--repo`, or give more of the fingerprint"),
    };
    if json {
        let mut shown = finding_json(finding);
        shown["attackPath"] = json!(finding.attack_path);
        shown["plain"] = json!(finding.plain);
        return json::emit(Exit::Ok, json!({ "finding": shown }), None);
    }
    print_finding(finding);
    Exit::Ok
}

fn print_finding(finding: &FindingRow) {
    println!("{}", finding.title);
    println!(
        "{}  {}  {}",
        finding.severity.as_deref().unwrap_or("-"),
        status_text(&finding.status),
        place(finding.file.as_deref(), finding.line)
    );
    println!("Repo: {}", finding.repo);
    println!("ID: {}", finding.fingerprint.as_deref().unwrap_or_default());
    if let Some(triage) = &finding.triage {
        let note = triage.note.as_deref().map(|note| format!(": {note}")).unwrap_or_default();
        println!("Decision: {}{note}", status_text(&triage.status));
    }
    if let Some(earlier) = &finding.earlier_decision {
        let who = earlier.decided_by.as_deref().unwrap_or("a team member");
        let day = earlier.decided_at.get(..10).unwrap_or(&earlier.decided_at);
        let until = earlier.accepted_until.as_deref().map(|end| format!(", until {}", end.get(..10).unwrap_or(end))).unwrap_or_default();
        println!("Earlier decision: {} by {who} on {day}{until}. The code changed, so it is open again.", status_text(&earlier.status));
    }
    match finding.needs_login {
        Some(true) => println!("Exposure: needs a login"),
        Some(false) => println!("Exposure: no login needed"),
        None => {}
    }
    if let Some(estimate) = &finding.estimated_severity {
        println!("Likely severity: {estimate} (an estimate, not counted in the Verdict)");
    }
    if let Some(missing) = &finding.missing_repo {
        println!("Missing repo: {} ({}:{}: {})", missing.name, missing.file, missing.line, missing.quote);
    }
    if let Some(line) = not_seen(finding) {
        println!("Latest Scan: {line}");
    }
    if let Some(scan_id) = &finding.status_reused_from {
        println!("Status: kept from Scan {scan_id}, which checked the same code");
    }
    let cards = attack_path::cards_of(&finding.status, finding.attack_path.as_ref(), finding.plain.as_ref());
    let plain_output = !stdout_is_terminal() || std::env::var_os("NO_COLOR").is_some_and(|value| !value.is_empty());
    println!();
    print!("{}", rail::render(&cards, if plain_output { rail::Look::Plain } else { rail::Look::Color }));
    for (heading, text) in [
        ("Who", &finding.actor),
        ("Impact", &finding.impact),
        ("Evidence", &finding.evidence),
        ("Fix", &finding.fix),
        ("Needs a person to check", &finding.needs),
    ] {
        if let Some(text) = text.as_deref().filter(|text| !text.is_empty()) {
            println!("\n{heading}:\n{text}");
        }
    }
}

fn open_count_line(found: &[FindingRow]) -> Option<String> {
    if !found.iter().all(|finding| finding.open.is_some()) {
        return None;
    }
    let counted: Vec<&FindingRow> = found.iter().filter(|finding| finding.open == Some(true)).collect();
    let unseen = not_seen_count(counted.iter().copied());
    Some(format!("{} open, {unseen} of them not seen by the latest Scan.", counted.len()))
}

fn file_entries(detail: &ScanDetail) -> Vec<(String, Option<u64>, Option<String>)> {
    match (&detail.artifacts, &detail.files) {
        (Some(artifacts), _) if !artifacts.is_empty() => artifacts
            .iter()
            .map(|artifact| (artifact.name.clone(), Some(artifact.size_bytes), Some(artifact.content_type.clone())))
            .collect(),
        (_, Some(files)) => files.iter().map(|name| (name.clone(), None, None)).collect(),
        _ => Vec::new(),
    }
}

async fn files(store: &Store, text: &str, json: bool) -> Exit {
    let client = match access::client(store, Scope::Read, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let detail = match detail_of(&client, text, None, json).await {
        Ok(detail) => detail,
        Err(exit) => return exit,
    };
    let entries = file_entries(&detail);
    if json {
        let listed: Vec<Value> =
            entries.iter().map(|(name, size, kind)| json!({ "name": name, "sizeBytes": size, "contentType": kind })).collect();
        return json::emit(Exit::Ok, json!({ "scanId": detail.scan_id, "files": listed }), None);
    }
    if entries.is_empty() {
        println!("Scan {} saved no files.", detail.scan_id);
        return Exit::Ok;
    }
    let mut rows = vec![["NAME", "SIZE", "TYPE"].map(String::from).to_vec()];
    for (name, size, kind) in &entries {
        rows.push(vec![name.clone(), size.map(|size| format!("{size} bytes")).unwrap_or_default(), kind.clone().unwrap_or_default()]);
    }
    print_table(&rows);
    println!("`elise files get {} <name>` saves one.", detail.scan_id);
    Exit::Ok
}

fn is_text(bytes: &[u8]) -> bool {
    !bytes.contains(&0) && std::str::from_utf8(bytes).is_ok()
}

fn stdout_is_terminal() -> bool {
    std::io::stdout().is_terminal() || std::env::var_os("ELISE_TEST_TERMINAL").is_some()
}

async fn files_get(store: &Store, text: &str, name: &str, out: Option<&str>, json: bool) -> Exit {
    let client = match access::client(store, Scope::Read, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let detail = match detail_of(&client, text, None, json).await {
        Ok(detail) => detail,
        Err(exit) => return exit,
    };
    let names: Vec<String> = file_entries(&detail).into_iter().map(|(name, _, _)| name).collect();
    if detail.files.is_some() && !names.iter().any(|known| known == name) {
        let message = format!("Scan {} has no file `{name}`. It saved: {}.", detail.scan_id, names.join(", "));
        return fail(json, Exit::Error, "file_not_found", &message, "elise files");
    }
    let bytes = match cli_results::scan_file(&client, &detail.scan_id, name).await {
        Ok(bytes) => bytes,
        Err(why) => return access::denied(json, why),
    };
    let Some(out) = out else {
        if json {
            if !is_text(&bytes) {
                let message = format!("`{name}` is not text, so --json cannot hold it. Add --out <path> to save it.");
                return fail(json, Exit::Usage, "binary_needs_out", &message, "elise help files");
            }
            let content = String::from_utf8_lossy(&bytes).into_owned();
            return json::emit(Exit::Ok, json!({ "scanId": detail.scan_id, "name": name, "bytes": bytes.len(), "content": content }), None);
        }
        if stdout_is_terminal() && !is_text(&bytes) {
            let message = format!("`{name}` is not text and stdout is a terminal. Add --out <path> to save it, or pipe it.");
            return fail(json, Exit::Usage, "binary_to_terminal", &message, "elise help files");
        }
        let mut stdout = std::io::stdout();
        return if stdout.write_all(&bytes).and_then(|()| stdout.flush()).is_ok() { Exit::Ok } else { Exit::Error };
    };
    let mut path = PathBuf::from(out);
    if path.is_dir() {
        path.push(name);
    }
    if let Err(why) = std::fs::write(&path, &bytes) {
        let message = format!("Could not write {}: {why}.", path.display());
        return fail(json, Exit::Error, "write_failed", &message, "elise help files");
    }
    if json {
        let fields = json!({ "scanId": detail.scan_id, "name": name, "bytes": bytes.len(), "path": path.display().to_string() });
        return json::emit(Exit::Ok, fields, None);
    }
    println!("Saved {} bytes to {}", bytes.len(), path.display());
    Exit::Ok
}

async fn diff(store: &Store, text: &str, json: bool) -> Exit {
    let client = match access::client(store, Scope::Read, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let row = match access::scan(&client, text, None, json).await {
        Ok(row) => row,
        Err(exit) => return exit,
    };
    let diff = match cli_results::scan_diff(&client, &row.scan_id).await {
        Ok(diff) => diff,
        Err(why) => return access::denied(json, why),
    };
    if json {
        return json::emit(Exit::Ok, diff, None);
    }
    if let Some(answers) = diff.get("fixCheck") {
        print_fix_check(&row.scan_id, &diff, answers);
        return Exit::Ok;
    }
    match diff.get("previousScanId").and_then(Value::as_str) {
        Some(previous) => println!("Scan {} compared with {previous}", row.scan_id),
        None => {
            println!("Scan {} has no earlier Scan to compare with.", row.scan_id);
            return Exit::Ok;
        }
    }
    let same = same_commit(&diff);
    let mut shown = false;
    for (key, heading) in [
        ("new", new_heading(same)),
        ("regressed", "Regressed"),
        ("stillOpen", "Still open"),
        ("fixed", if same { "Scans disagree" } else { "Checked, not found" }),
        ("notRechecked", "Not rechecked"),
    ] {
        let items = list_of(&diff, key);
        if items.is_empty() {
            continue;
        }
        shown = true;
        println!("{heading} ({}):", items.len());
        for item in items {
            println!("{}", problem_line(item));
        }
    }
    if !shown {
        println!("No changes.");
    }
    Exit::Ok
}

fn print_group<'a>(heading: &str, items: impl IntoIterator<Item = &'a Value>) -> bool {
    let items: Vec<&Value> = items.into_iter().collect();
    if items.is_empty() {
        return false;
    }
    println!("{heading} ({}):", items.len());
    for item in &items {
        println!("{}", problem_line(item));
    }
    true
}

fn same_commit(diff: &Value) -> bool {
    diff.get("sameCommit").and_then(Value::as_bool) == Some(true)
}

fn new_heading(same_commit: bool) -> &'static str {
    if same_commit {
        "Found for the first time"
    } else {
        "New"
    }
}

fn print_fix_check(scan_id: &str, diff: &Value, answers: &Value) {
    let same = same_commit(diff);
    let first = answers.get("firstScanId").and_then(Value::as_str).unwrap_or("-");
    println!("Scan {scan_id} is a fix check of {first}");
    if answers.get("answers").is_some() {
        print_verified(list_of(answers, "answers"));
        return;
    }
    let found = list_of(answers, "foundAgain");
    let mut shown = print_group("Found again", found);
    let (gone, gone_note) = if same {
        ("Scans disagree", "Elise still lists them as open.")
    } else {
        ("Not found", "Elise looked again and did not find it. Elise still lists it as open.")
    };
    if print_group(gone, list_of(answers, "notFound")) {
        println!("{gone_note}");
        shown = true;
    }
    shown |= print_group("Not re-checked", list_of(answers, "notRechecked"));
    if !shown {
        println!("The first Scan's branch had no open problems to look for.");
    }
    print_group(new_heading(same), list_of(diff, "new"));
    let among_found = |item: &Value| found.iter().any(|other| other.get("fingerprint") == item.get("fingerprint"));
    print_group("Also reported, seen before on that branch", list_of(diff, "stillOpen").iter().filter(|item| !among_found(item)));
}

fn print_verified(answers: &[Value]) {
    println!("It looked for no new problems.");
    for (answer, heading) in [("fix_seen", "Fix seen"), ("still_there", "Still there"), ("cant_tell", "Can't tell")] {
        let items: Vec<&Value> = answers.iter().filter(|item| text_of(item, "answer") == answer).collect();
        if items.is_empty() {
            continue;
        }
        println!("{heading} ({}):", items.len());
        for item in items {
            println!("{}", problem_line(item));
            if let Some(fix) = item.get("fix") {
                println!("      stopped by {}", place(fix.get("file").and_then(Value::as_str), fix.get("line").and_then(Value::as_i64)));
            }
            if let Some(reason) = item.get("reason").and_then(Value::as_str) {
                println!("      {reason}");
            }
        }
        if answer == "fix_seen" {
            println!("Elise still lists it as open until you decide it.");
        }
    }
    if answers.is_empty() {
        println!("The first Scan's branch had no open problems to check.");
    }
}

async fn verdict(store: &Store, text: &str, commit: Option<&str>, json: bool) -> Exit {
    let client = match access::client(store, Scope::Read, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let target = match access::repo(&client, text, json).await {
        Ok(target) => target,
        Err(exit) => return exit,
    };
    let (branch, commit) = match commit {
        Some(commit) => (None, commit.to_string()),
        None => {
            let detail = match cli_repos::get_repo(&client, &target.repo.id).await {
                Ok(detail) => detail,
                Err(why) => return access::denied(json, why),
            };
            let wanted = target.branch.as_deref();
            let chosen = detail.branches.iter().find(|branch| match wanted {
                Some(name) => branch.name == name,
                None => branch.is_default,
            });
            match chosen.and_then(|branch| branch.latest_commit.clone().map(|commit| (branch.name.clone(), commit))) {
                Some((branch, commit)) => (Some(branch), commit),
                None => {
                    let which = wanted.map(|name| format!("The branch {name}")).unwrap_or_else(|| "The default branch".to_string());
                    let message = format!(
                        "{which} of {} has no succeeded Scan, so there is no commit to judge. Pass --commit <sha>.",
                        target.repo.name()
                    );
                    return fail(json, Exit::Error, "no_commit", &message, "elise help verdict");
                }
            }
        }
    };
    let answer = match cli_results::verdict(&client, &target.repo.id, &commit).await {
        Ok(answer) => answer,
        Err(why) => return access::denied(json, why),
    };
    if json {
        return json::emit(
            Exit::Ok,
            json!({ "repo": { "id": target.repo.id, "name": target.repo.name() }, "branch": branch, "verdict": answer }),
            None,
        );
    }
    print_verdict(branch.as_deref(), &answer);
    Exit::Ok
}
