#![allow(dead_code)]

pub mod manage;

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

pub mod comments;

pub const CODE: &str = "PAIR-CODE-1";
pub const RUNNER_NAME: &str = "build-box";
pub const ACCOUNT_NAME: &str = "Acme Security";
pub const IDLE_WAIT_HEADER: &str = "x-elise-idle-wait-seconds";

#[derive(Default)]
pub struct State {
    issued: usize,
    live: BTreeSet<String>,
    revoked: Vec<String>,
    revokes_fail: bool,
    jobs: VecDeque<String>,
    claims: Vec<String>,
    claim_times: Vec<std::time::Instant>,
    idle_wait: Option<String>,
    archives: BTreeMap<String, Vec<u8>>,
    archive_downloads: Vec<String>,
    results: Vec<(String, String)>,
    remove_after_result: bool,
    spend_only: bool,
    findings: Vec<(String, String)>,
    findings_at_ms: Vec<u128>,
    findings_answer: Option<u16>,
    findings_failures: usize,
    findings_before_result: Vec<usize>,
    cancelled: BTreeSet<String>,
    job_checks: Vec<String>,
    job_checks_fail: Option<u16>,
    claims_held: bool,
    a_claim_was_held: bool,
    empty_claims: usize,
    no_login_routes: bool,
    login_starts: Vec<String>,
    login_pending: bool,
    login_approved: bool,
    login_refused: bool,
    login_expires_at: Option<String>,
    login_script: VecDeque<String>,
    login_check_times: Vec<std::time::Instant>,
    login_choice: Option<(bool, Option<String>)>,
    access_issued: usize,
    access_live: BTreeSet<String>,
    access_revokes_fail: bool,
    access_calls: Vec<String>,
    access_scopes: BTreeMap<String, String>,
    may_record_decisions: Option<bool>,
    access_requests: Vec<String>,
    repos: Vec<serde_json::Value>,
    projects: Vec<serde_json::Value>,
    branches: BTreeMap<String, Vec<serde_json::Value>>,
    verdicts: BTreeMap<(String, String), serde_json::Value>,
    scans: Vec<serde_json::Value>,
    runners: Vec<serde_json::Value>,
    scan_posts: Vec<serde_json::Value>,
    start_hints: Vec<(String, Option<String>)>,
    repo_posts: Vec<serde_json::Value>,
    cross_check_posts: Vec<(String, serde_json::Value)>,
    cross_check_jobs: VecDeque<String>,
    cross_check_result_answer: Option<(u16, String)>,
    status_script: VecDeque<String>,
    reports: BTreeMap<String, String>,
    scan_start_refusal: Option<(u16, String)>,
    result_findings: Vec<serde_json::Value>,
    findings_scanned: Option<bool>,
    result_files: BTreeMap<(String, String), Vec<u8>>,
    result_diffs: BTreeMap<String, serde_json::Value>,
    traces: BTreeMap<String, serde_json::Value>,
    app_archives: BTreeMap<String, Vec<serde_json::Value>>,
    archive_uploads: Vec<Upload>,
    archive_removals: Vec<String>,
    archive_refusal: Option<(u16, String)>,
    renames: Vec<(String, serde_json::Value)>,
    rename_refusal: Option<(u16, String)>,
    notes: comments::Notes,
    triage_puts: Vec<serde_json::Value>,
    reason_checks: Vec<serde_json::Value>,
    weak_reason: bool,
    triage_refusal: Option<(u16, String)>,
    triage_needs_note: bool,
    usage: usage_stub::UsageState,
}

pub mod usage_stub;

#[derive(Clone, Debug)]
pub struct Upload {
    pub path: String,
    pub content_type: Option<String>,
    pub declared_length: Option<usize>,
    pub bytes: Vec<u8>,
}

pub const NEW_SCAN_ID: &str = "zd3u73nfd-06ac9c07-b80c-45da-8fc5-ece4768b5b22";
pub const USER_CODE: &str = "WXYZ-1234";
pub const VERIFICATION_URL: &str = "https://app.example/device?code=WXYZ-1234";
const DEVICE_CODE: &str = "device-code-secret-77";

pub struct Engine {
    pub url: String,
    state: Arc<Mutex<State>>,
}

impl Engine {
    pub fn start() -> Engine {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a free local port");
        let url = format!("http://{}", listener.local_addr().unwrap());
        let state = Arc::new(Mutex::new(State::default()));
        let shared = state.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let state = shared.clone();
                std::thread::spawn(move || serve(stream, &state));
            }
        });
        Engine { url, state }
    }

    pub fn unreachable_url() -> String {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a free local port");
        format!("http://{}", listener.local_addr().unwrap())
    }

    pub fn tokens(&self) -> Vec<String> {
        let issued = self.state.lock().unwrap().issued;
        (1..=issued).map(token_number).collect()
    }

    pub fn live(&self) -> BTreeSet<String> {
        self.state.lock().unwrap().live.clone()
    }

    pub fn revoked(&self) -> Vec<String> {
        self.state.lock().unwrap().revoked.clone()
    }

    pub fn remove_all_runners(&self) {
        self.state.lock().unwrap().live.clear();
    }

    pub fn fail_revokes(&self) {
        self.state.lock().unwrap().revokes_fail = true;
    }

    pub fn queue_job(&self, job: String) {
        self.state.lock().unwrap().jobs.push_back(job);
    }

    pub fn queue_cross_check(&self, job: serde_json::Value) {
        self.state.lock().unwrap().cross_check_jobs.push_back(job.to_string());
    }

    pub fn answer_no_job_to_claims(&self, count: usize) {
        self.state.lock().unwrap().empty_claims = count;
    }

    // The zip an upload Scan's job downloads. A Scan with none answers as Elise does once the zip
    // was removed.
    pub fn serve_archive(&self, scan_id: &str, zip: Vec<u8>) {
        self.state.lock().unwrap().archives.insert(scan_id.to_string(), zip);
    }

    // The bodies of the claims the Runner sent, as JSON (null for an empty body).
    pub fn claims(&self) -> Vec<serde_json::Value> {
        let state = self.state.lock().unwrap();
        state
            .claims
            .iter()
            .map(|body| if body.is_empty() { serde_json::Value::Null } else { serde_json::from_str(body).expect("a claim is JSON") })
            .collect()
    }

    pub fn send_idle_wait(&self, value: &str) {
        self.state.lock().unwrap().idle_wait = Some(value.to_string());
    }

    pub fn claim_times(&self) -> Vec<std::time::Instant> {
        self.state.lock().unwrap().claim_times.clone()
    }

    pub fn archive_downloads(&self) -> Vec<String> {
        self.state.lock().unwrap().archive_downloads.clone()
    }

    pub fn finding_batches(&self) -> Vec<Vec<serde_json::Value>> {
        let state = self.state.lock().unwrap();
        state.findings.iter().map(|(_, body)| batch_of(body)).collect()
    }

    pub fn finding_times(&self) -> Vec<u128> {
        self.state.lock().unwrap().findings_at_ms.clone()
    }

    pub fn batches_before_results(&self) -> Vec<usize> {
        self.state.lock().unwrap().findings_before_result.clone()
    }

    pub fn fail_findings_first(&self, times: usize) {
        self.state.lock().unwrap().findings_failures = times;
    }

    pub fn answer_findings_with(&self, status: u16) {
        self.state.lock().unwrap().findings_answer = Some(status);
    }

    pub fn results(&self) -> Vec<(String, serde_json::Value)> {
        let state = self.state.lock().unwrap();
        state.results.iter().map(|(id, body)| (id.clone(), serde_json::from_str(body).expect("a result is JSON"))).collect()
    }

    pub fn hold_claims(&self) {
        self.state.lock().unwrap().claims_held = true;
    }

    pub fn wait_for_a_held_claim(&self) {
        let held = until(|| self.state.lock().unwrap().a_claim_was_held);
        assert!(held, "no claim reached the engine");
    }

    pub fn release_claims(&self) {
        self.state.lock().unwrap().claims_held = false;
    }

    pub fn without_login_routes(&self) {
        self.state.lock().unwrap().no_login_routes = true;
    }

    pub fn login_starts(&self) -> Vec<serde_json::Value> {
        let state = self.state.lock().unwrap();
        state.login_starts.iter().map(|body| serde_json::from_str(body).expect("a login start is JSON")).collect()
    }

    pub fn wait_for_a_pending_login(&self) {
        let started = until(|| self.state.lock().unwrap().login_pending);
        assert!(started, "no login was started");
    }

    pub fn approve_login(&self) {
        self.state.lock().unwrap().login_approved = true;
    }

    pub fn approve_login_with(&self, run_scans: bool, cli_scope: Option<&str>) {
        let mut state = self.state.lock().unwrap();
        state.login_choice = Some((run_scans, cli_scope.map(str::to_string)));
        state.login_approved = true;
    }

    pub fn access_tokens(&self) -> Vec<String> {
        let issued = self.state.lock().unwrap().access_issued;
        (1..=issued).map(access_token_number).collect()
    }

    pub fn revoke_all_cli_access(&self) {
        self.state.lock().unwrap().access_live.clear();
    }

    pub fn live_access(&self) -> Vec<String> {
        self.state.lock().unwrap().access_live.iter().cloned().collect()
    }

    pub fn fail_access_revokes(&self, fail: bool) {
        self.state.lock().unwrap().access_revokes_fail = fail;
    }

    pub fn access_calls(&self) -> Vec<String> {
        self.state.lock().unwrap().access_calls.clone()
    }

    pub fn grant_cli_access(&self, scope: &str) -> String {
        let mut state = self.state.lock().unwrap();
        state.access_issued += 1;
        let token = access_token_number(state.access_issued);
        state.access_live.insert(token.clone());
        state.access_scopes.insert(token.clone(), scope.to_string());
        token
    }

    pub fn say_may_record_decisions(&self, may: bool) {
        self.state.lock().unwrap().may_record_decisions = Some(may);
    }

    pub fn access_requests(&self) -> Vec<String> {
        self.state.lock().unwrap().access_requests.clone()
    }

    pub fn add_project(&self, project: serde_json::Value) {
        self.state.lock().unwrap().projects.push(project);
    }

    pub fn add_repo(&self, repo: serde_json::Value) {
        self.state.lock().unwrap().repos.push(repo);
    }

    pub fn set_branches(&self, repo_id: &str, branches: Vec<serde_json::Value>) {
        self.state.lock().unwrap().branches.insert(repo_id.to_string(), branches);
    }

    pub fn set_verdict(&self, repo_id: &str, commit: &str, verdict: serde_json::Value) {
        self.state.lock().unwrap().verdicts.insert((repo_id.to_string(), commit.to_string()), verdict);
    }

    pub fn add_scan(&self, scan: serde_json::Value) {
        self.state.lock().unwrap().scans.push(scan);
    }

    pub fn add_runner(&self, id: &str, name: &str, state: &str) {
        self.state.lock().unwrap().runners.push(serde_json::json!({
            "id": id,
            "name": name,
            "state": state,
            "createdAt": "2026-11-01T00:00:00.000Z",
            "expiresAt": null,
            "pairedAt": "2026-11-01T00:00:00.000Z",
            "lastSeenAt": null,
        }));
    }

    pub fn start_hints(&self) -> Vec<(String, Option<String>)> {
        self.state.lock().unwrap().start_hints.clone()
    }

    pub fn scan_posts(&self) -> Vec<serde_json::Value> {
        self.state.lock().unwrap().scan_posts.clone()
    }

    pub fn repo_posts(&self) -> Vec<serde_json::Value> {
        self.state.lock().unwrap().repo_posts.clone()
    }

    pub fn cross_check_posts(&self) -> Vec<(String, serde_json::Value)> {
        self.state.lock().unwrap().cross_check_posts.clone()
    }

    pub fn add_archive(&self, repo_id: &str, archive: serde_json::Value) {
        self.state.lock().unwrap().app_archives.entry(repo_id.to_string()).or_default().push(archive);
    }

    pub fn archive_uploads(&self) -> Vec<Upload> {
        self.state.lock().unwrap().archive_uploads.clone()
    }

    pub fn archive_removals(&self) -> Vec<String> {
        self.state.lock().unwrap().archive_removals.clone()
    }

    pub fn refuse_archive_uploads(&self, status: u16, message: &str) {
        self.state.lock().unwrap().archive_refusal = Some((status, message.to_string()));
    }

    pub fn renames(&self) -> Vec<(String, serde_json::Value)> {
        self.state.lock().unwrap().renames.clone()
    }

    pub fn refuse_renames(&self, status: u16, message: &str) {
        self.state.lock().unwrap().rename_refusal = Some((status, message.to_string()));
    }

    pub fn script_new_scan(&self, statuses: &[&str]) {
        self.state.lock().unwrap().status_script = statuses.iter().map(|status| status.to_string()).collect();
    }

    pub fn set_report(&self, scan_id: &str, report: &str) {
        self.state.lock().unwrap().reports.insert(scan_id.to_string(), report.to_string());
    }

    pub fn refuse_scan_start(&self, status: u16, message: &str) {
        self.state.lock().unwrap().scan_start_refusal = Some((status, message.to_string()));
    }

    pub fn triage_puts(&self) -> Vec<serde_json::Value> {
        self.state.lock().unwrap().triage_puts.clone()
    }

    pub fn reason_checks(&self) -> Vec<serde_json::Value> {
        self.state.lock().unwrap().reason_checks.clone()
    }

    pub fn flag_weak_reasons(&self) {
        self.state.lock().unwrap().weak_reason = true;
    }

    pub fn refuse_triage(&self, status: u16, message: &str) {
        self.state.lock().unwrap().triage_refusal = Some((status, message.to_string()));
    }

    pub fn require_triage_note(&self) {
        self.state.lock().unwrap().triage_needs_note = true;
    }

    pub fn set_findings_scanned(&self, scanned: bool) {
        self.state.lock().unwrap().findings_scanned = Some(scanned);
    }

    pub fn add_finding(&self, finding: serde_json::Value) {
        self.state.lock().unwrap().result_findings.push(finding);
    }

    pub fn set_file(&self, scan_id: &str, name: &str, bytes: &[u8]) {
        self.state.lock().unwrap().result_files.insert((scan_id.to_string(), name.to_string()), bytes.to_vec());
    }

    pub fn set_diff(&self, scan_id: &str, diff: serde_json::Value) {
        self.state.lock().unwrap().result_diffs.insert(scan_id.to_string(), diff);
    }

    pub fn set_trace(&self, scan_id: &str, trace: serde_json::Value) {
        self.state.lock().unwrap().traces.insert(scan_id.to_string(), trace);
    }

    pub fn login_expires_at(&self, expires_at: &str) {
        self.state.lock().unwrap().login_expires_at = Some(expires_at.to_string());
    }

    pub fn script_login_checks(&self, answers: &[&str]) {
        self.state.lock().unwrap().login_script = answers.iter().map(|answer| answer.to_string()).collect();
    }

    pub fn login_checks(&self) -> Vec<std::time::Instant> {
        self.state.lock().unwrap().login_check_times.clone()
    }

    pub fn refuse_login_checks(&self) {
        self.state.lock().unwrap().login_refused = true;
    }

    pub fn cancel_job(&self, scan_id: &str) {
        self.state.lock().unwrap().cancelled.insert(scan_id.to_string());
    }

    pub fn fail_job_checks(&self, status: u16) {
        self.state.lock().unwrap().job_checks_fail = Some(status);
    }

    pub fn job_checks(&self) -> Vec<String> {
        self.state.lock().unwrap().job_checks.clone()
    }

    pub fn wait_for_a_job_check(&self) {
        let asked = until(|| !self.state.lock().unwrap().job_checks.is_empty());
        assert!(asked, "the Runner never asked for the job state");
    }

    pub fn keep_only_spend(&self) {
        self.state.lock().unwrap().spend_only = true;
    }

    pub fn remove_runners_after_the_next_result(&self) {
        self.state.lock().unwrap().remove_after_result = true;
    }
}

pub fn job(scan_id: &str, phase_prompts: [&str; 4]) -> String {
    job_at(scan_id, REPO_URL, phase_prompts)
}

pub fn job_with_profile(scan_id: &str, profile: &str, phase_prompts: [&str; 4]) -> String {
    let mut job: serde_json::Value = serde_json::from_str(&job_at(scan_id, REPO_URL, phase_prompts)).unwrap();
    job["profile"] = profile.into();
    job.to_string()
}

pub fn job_at(scan_id: &str, repo: &str, phase_prompts: [&str; 4]) -> String {
    let phases: Vec<serde_json::Value> = ["recon", "hunt", "check", "report"]
        .iter()
        .zip(phase_prompts)
        .map(|(phase, prompt)| serde_json::json!({ "phase": phase, "prompt": prompt }))
        .collect();
    serde_json::json!({
        "scanId": scan_id,
        "repo": repo,
        "ref": null,
        "skill": "full",
        "profile": "standard",
        "model": "claude-sonnet-5-5",
        "effort": "high",
        "profileCapUsd": 12,
        "maxBudgetUsd": 50,
        "prompt": "single prompt",
        "phasePrompts": phases,
        "priorsJson": "",
    })
    .to_string()
}

pub fn recon_entry(surface: &str, file: &str, class: &str) -> serde_json::Value {
    serde_json::json!({ "surface": surface, "boundary": format!("{file}#guard"), "subsystem": "packages/api", "paths": [file], "classes": [class] })
}

pub fn recon_rule(entries: &[serde_json::Value]) -> serde_json::Value {
    serde_json::json!({ "when": ["You are the reconnaissance run"], "answer": { "architecture": "An API with uploads.", "entries": entries } })
}

pub const MERGE: &str = "You judge which candidates";

pub fn merge_rule(groups: serde_json::Value) -> serde_json::Value {
    serde_json::json!({ "when": [MERGE], "answer": { "groups": groups } })
}

pub fn apart_rule(fingerprints: &[&str]) -> serde_json::Value {
    merge_rule(serde_json::json!([{ "fingerprints": fingerprints, "same": "no", "reason": "different causes" }]))
}

pub fn numbered_lines() -> String {
    (1..=60).map(|n| format!("export const line{n} = {n};\n")).collect()
}

pub fn facts_answer(record: serde_json::Value) -> serde_json::Value {
    use serde_json::{json, Value};
    let place = |at: &Value| {
        let line = at["trace"][0]["line"].as_u64().unwrap_or(1);
        json!({"file": at["trace"][0]["file"], "line": line, "quote": format!("line{line} = {line}")})
    };
    let (entry, reach) = if record["verdict"] == "rejected" { (Value::Null, Value::Null) } else { (place(&record), place(&record)) };
    let missing = match record["blocker"].as_str() {
        Some(blocker) => json!({"blocker": blocker, "what": "something the code does not hold"}),
        None => Value::Null,
    };
    let facts = json!({"entry": entry, "reach": reach, "guard": {"looked_for": "a type check", "found": null}, "missing": missing});
    json!({"facts": facts, "record": record})
}

pub fn line_of(fingerprint: &str) -> u64 {
    fingerprint.rsplit('-').next().and_then(|number| number.parse().ok()).unwrap_or(1)
}

pub fn candidate(fingerprint: &str) -> serde_json::Value {
    serde_json::json!({"fingerprint": fingerprint, "class": "injection", "function": fingerprint, "proposed_verdict": "confirmed", "title": "Upload accepts any type", "trace": [{"kind": "sink", "file": "src/upload.ts", "line": line_of(fingerprint), "scope": "upload", "description": "the write"}]})
}

pub const CRITIC: &str = "You are the coverage critic";

pub fn clean_critic() -> serde_json::Value {
    serde_json::json!({ "when": [CRITIC], "answer": { "missing_units": [], "reassign_ids": [] } })
}

pub fn hunted_unit(id: &str, file: &str, fingerprints: &[&str]) -> serde_json::Value {
    let disposition = if fingerprints.is_empty() { "covered" } else { "candidate" };
    serde_json::json!({
        "coverage_id": id, "disposition": disposition, "reviewed_paths": [file],
        "checks": [{ "agent_id": "hunter", "reviewed_paths": [file], "invariant": "only images are stored", "method": "source", "result": "read", "artifact": null }],
        "candidate_fingerprints": fingerprints, "unresolved": []
    })
}

// An upload Scan's job: the app's name as its repo, and an archive source.
pub fn archive_job(scan_id: &str, app: &str, phase_prompts: [&str; 4]) -> String {
    let mut job: serde_json::Value = serde_json::from_str(&job_at(scan_id, app, phase_prompts)).unwrap();
    job["source"] = serde_json::json!({ "kind": "archive", "archiveId": "7a2e1d0c-3b4f-4a51-8c62-9d03e4f5a6b7" });
    job.to_string()
}

// A zip of these files, deflated as zip tools write them.
pub fn zip_of(files: &[(&str, &str)]) -> Vec<u8> {
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, text) in files {
        writer.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
        writer.write_all(text.as_bytes()).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

pub const REPO_URL: &str = "https://github.com/acme/widgets";
pub const REPO: &str = "acme/widgets";

fn token_number(n: usize) -> String {
    format!("elise-test-token-{n}-0f9a7c")
}

fn issued_tokens(state: &State) -> Vec<String> {
    (1..=state.issued).map(token_number).chain((1..=state.access_issued).map(access_token_number)).collect()
}

const ACCOUNT_ID: &str = "5b0c3f0e-1d2a-4c3b-8e4f-6a7b8c9d0e1f";
pub const RUNNER_ID: &str = "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b";
const ACCESS_ID: &str = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

fn access_token_number(n: usize) -> String {
    format!("elc_test{n}0f9a7c")
}

pub struct Request {
    method: String,
    path: String,
    bearer: Option<String>,
    account: Option<String>,
    start_hint: Option<String>,
    body: String,
    raw: Vec<u8>,
    content_type: Option<String>,
    declared_length: Option<usize>,
}

fn read_request(stream: &TcpStream) -> Option<Request> {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let mut parts = line.split_whitespace();
    let method = parts.next()?.to_string();
    let path = parts.next()?.to_string();
    let mut length = 0;
    let mut bearer = None;
    let mut account = None;
    let mut start_hint = None;
    let mut content_type = None;
    let mut declared_length = None;
    loop {
        let mut header = String::new();
        reader.read_line(&mut header).ok()?;
        let header = header.trim_end();
        if header.is_empty() {
            break;
        }
        let (name, value) = header.split_once(':')?;
        let value = value.trim();
        match name.to_ascii_lowercase().as_str() {
            "content-length" => {
                length = value.parse().ok()?;
                declared_length = Some(length);
            }
            "content-type" => content_type = Some(value.to_string()),
            "authorization" => bearer = value.strip_prefix("Bearer ").map(str::to_string),
            "x-account-id" => account = Some(value.to_string()),
            "x-elise-start-hint" => start_hint = Some(value.to_string()),
            _ => {}
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body).ok()?;
    Some(Request {
        method,
        path,
        bearer,
        account,
        start_hint,
        body: String::from_utf8_lossy(&body).into_owned(),
        raw: body,
        content_type,
        declared_length,
    })
}

fn serve(mut stream: TcpStream, state: &Mutex<State>) {
    let Some(request) = read_request(&stream) else {
        return;
    };
    if request.path == "/runners/claim" {
        hold_while_claims_are_held(state);
    }
    if let Some(zip) = archive_of(&request, &mut state.lock().unwrap()) {
        let _ = write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: application/zip\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            zip.len()
        );
        let _ = stream.write_all(&zip);
        return;
    }
    if let Some((status, bytes)) = file_of(&request, &mut state.lock().unwrap()) {
        let _ = write!(
            stream,
            "HTTP/1.1 {status} {}\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            if status == 200 { "OK" } else { "Error" },
            bytes.len()
        );
        let _ = stream.write_all(&bytes);
        return;
    }
    let (status, body) = answer(&request, &mut state.lock().unwrap());
    if status == 0 {
        return;
    }
    let reason = if status == 200 { "OK" } else { "Error" };
    let idle = request.path == "/runners/claim" && body.starts_with(r#"{"data":null"#) && status == 200;
    let idle_wait = state.lock().unwrap().idle_wait.clone().filter(|_| idle);
    let idle_wait = idle_wait.map(|value| format!("{IDLE_WAIT_HEADER}: {value}\r\n")).unwrap_or_default();
    let _ = write!(
        stream,
        "HTTP/1.1 {status} {reason}\r\n{idle_wait}Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
}

fn next_job(jobs: &mut VecDeque<String>, claim: &str) -> Option<String> {
    let wanted = serde_json::from_str::<serde_json::Value>(claim).ok().and_then(|body| body["scanId"].as_str().map(str::to_string));
    let Some(wanted) = wanted else {
        return jobs.pop_front();
    };
    let at =
        jobs.iter().position(|job| serde_json::from_str::<serde_json::Value>(job).is_ok_and(|job| job["scanId"] == wanted.as_str()))?;
    jobs.remove(at)
}

fn hold_while_claims_are_held(state: &Mutex<State>) {
    until(|| {
        let mut state = state.lock().unwrap();
        state.a_claim_was_held |= state.claims_held;
        !state.claims_held
    });
}

// The zip of a job, for a live token, when the engine has one for that Scan.
fn archive_of(request: &Request, state: &mut State) -> Option<Vec<u8>> {
    let live = request.bearer.as_ref().is_some_and(|token| state.live.contains(token));
    let scan_id = request.path.strip_prefix("/runners/jobs/")?.strip_suffix("/archive")?.to_string();
    if request.method != "GET" || !live {
        return None;
    }
    state.archive_downloads.push(scan_id.clone());
    state.archives.get(&scan_id).cloned()
}

fn file_of(request: &Request, state: &mut State) -> Option<(u16, Vec<u8>)> {
    request.bearer.as_ref().filter(|token| state.access_live.contains(*token))?;
    let rest = request.path.strip_prefix("/scans/")?;
    let (scan_id, name) = rest.split_once("/files/")?;
    if request.method != "GET" || request.account.as_deref() != Some(ACCOUNT_ID) {
        return None;
    }
    state.access_requests.push(format!("{} {}", request.method, request.path));
    let report = if name == "REPORT.md" { state.reports.get(scan_id).map(|report| report.clone().into_bytes()) } else { None };
    Some(match state.result_files.get(&(scan_id.to_string(), name.to_string())).cloned().or(report) {
        Some(bytes) => (200, bytes),
        None => (404, br#"{"data":null,"error":{"code":"NOT_FOUND","message":"File not found"}}"#.to_vec()),
    })
}

fn decoded(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut index = 0;
    while index < bytes.len() {
        let hex = bytes
            .get(index + 1..index + 3)
            .and_then(|pair| std::str::from_utf8(pair).ok())
            .and_then(|pair| u8::from_str_radix(pair, 16).ok());
        match (bytes[index], hex) {
            (b'%', Some(byte)) => {
                out.push(byte);
                index += 3;
            }
            (byte, _) => {
                out.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8(out).unwrap_or_default()
}

fn batch_of(body: &str) -> Vec<serde_json::Value> {
    let body: serde_json::Value = serde_json::from_str(body).expect("a batch is JSON");
    body["findings"].as_array().expect("a batch holds findings").clone()
}

pub const ARCHIVE_REMOVED: &str = "The zip this Scan reads was removed before the Runner could download it, so the Scan did not run.";

const REJECTED: (u16, &str) = (401, r#"{"data":null,"error":{"code":"unauthorized"}}"#);

fn answer(request: &Request, state: &mut State) -> (u16, String) {
    let live = request.bearer.as_ref().is_some_and(|token| state.live.contains(token));
    if live && request.path == "/runners/claim" {
        state.claims.push(request.body.clone());
        state.claim_times.push(std::time::Instant::now());
    }
    if state.no_login_routes && request.path.starts_with("/runners/login/") {
        return (404, r#"{"data":null,"error":{"code":"not_found"}}"#.to_string());
    }
    match (request.method.as_str(), request.path.as_str()) {
        ("POST", "/runners/login/start") => {
            state.login_starts.push(request.body.clone());
            state.login_pending = true;
            state.login_approved = false;
            let expires_at = state.login_expires_at.as_deref().unwrap_or("2099-01-01T00:00:00.000Z");
            let body = format!(
                r#"{{"data":{{"userCode":"{USER_CODE}","verificationUrl":"{VERIFICATION_URL}","deviceCode":"{DEVICE_CODE}","expiresAt":"{expires_at}"}},"error":null}}"#
            );
            (200, body)
        }
        ("POST", "/runners/login/check") if state.login_pending && !state.login_script.is_empty() => {
            state.login_check_times.push(std::time::Instant::now());
            let data = state.login_script.pop_front().unwrap_or_default();
            (200, format!(r#"{{"data":{data},"error":null}}"#))
        }
        ("POST", "/runners/login/check") if state.login_refused || !request.body.contains(DEVICE_CODE) || !state.login_pending => {
            (403, r#"{"data":null,"error":{"code":"forbidden"}}"#.to_string())
        }
        ("POST", "/runners/login/check") if !state.login_approved => (200, r#"{"data":{"status":"pending"},"error":null}"#.to_string()),
        ("POST", "/runners/login/check") => {
            state.login_pending = false;
            let (run_scans, cli_scope) = state.login_choice.clone().unwrap_or((true, None));
            let mut data = serde_json::json!({ "status": "approved", "accountId": ACCOUNT_ID, "accountName": ACCOUNT_NAME });
            if run_scans {
                state.issued += 1;
                let token = token_number(state.issued);
                state.live.insert(token.clone());
                data["runnerId"] = RUNNER_ID.into();
                data["name"] = RUNNER_NAME.into();
                data["token"] = token.into();
            }
            if let Some(scope) = cli_scope {
                state.access_issued += 1;
                let token = access_token_number(state.access_issued);
                state.access_live.insert(token.clone());
                state.access_scopes.insert(token.clone(), scope.clone());
                data["cliAccess"] =
                    serde_json::json!({ "id": ACCESS_ID, "accountId": ACCOUNT_ID, "name": RUNNER_NAME, "scope": scope, "token": token });
            }
            (200, serde_json::json!({ "data": data, "error": null }).to_string())
        }
        _ if request.bearer.as_ref().is_some_and(|token| token.starts_with("elc_")) => cli_answer(request, state),
        ("POST", "/runners/enroll") => {
            if !request.body.contains(&format!("\"{CODE}\"")) {
                return (403, r#"{"data":null,"error":{"code":"invalid_code"}}"#.to_string());
            }
            state.issued += 1;
            let token = token_number(state.issued);
            state.live.insert(token.clone());
            let body = format!(r#"{{"data":{{"name":"{RUNNER_NAME}","accountName":"{ACCOUNT_NAME}","token":"{token}"}},"error":null}}"#);
            (200, body)
        }
        ("GET", "/runners/me") if live => {
            (200, format!(r#"{{"data":{{"runnerId":"{RUNNER_ID}","name":"{RUNNER_NAME}","accountName":"{ACCOUNT_NAME}"}},"error":null}}"#))
        }
        ("DELETE", "/runners/me") if state.revokes_fail => (503, r#"{"data":null,"error":{"code":"unavailable"}}"#.to_string()),
        ("DELETE", "/runners/me") if live => {
            let token = request.bearer.clone().unwrap();
            state.live.remove(&token);
            state.revoked.push(token);
            (200, r#"{"data":{"ok":true},"error":null}"#.to_string())
        }
        ("GET", path) if live && path.starts_with("/runners/jobs/") && path.ends_with("/archive") => {
            (404, format!(r#"{{"data":null,"error":{{"code":"NOT_FOUND","message":"{ARCHIVE_REMOVED}"}}}}"#))
        }
        ("GET", path) if live && path.starts_with("/runners/jobs/") => {
            let scan_id = path.trim_start_matches("/runners/jobs/").to_string();
            state.job_checks.push(scan_id.clone());
            if let Some(status) = state.job_checks_fail {
                return (status, r#"{"data":null,"error":{"code":"unavailable"}}"#.to_string());
            }
            let job_state = if state.cancelled.contains(&scan_id) { "cancelled" } else { "claimed" };
            (200, format!(r#"{{"data":{{"state":"{job_state}"}},"error":null}}"#))
        }
        ("POST", "/runners/cross-checks/claim") if live => {
            let job = state.cross_check_jobs.pop_front().unwrap_or_else(|| "null".to_string());
            (200, format!(r#"{{"data":{job},"error":null}}"#))
        }
        ("POST", path) if live && path.starts_with("/runners/cross-checks/") && path.ends_with("/result") => {
            state.cross_check_result_answer.clone().unwrap_or_else(|| {
                let body: serde_json::Value = serde_json::from_str(&request.body).unwrap_or_default();
                let stored = body["verdicts"].as_array().map_or(0, Vec::len);
                data(serde_json::json!({ "recorded": true, "stored": stored, "downgraded": 0, "dropped": 0 }))
            })
        }
        ("POST", "/runners/claim") if live && state.empty_claims > 0 => {
            state.empty_claims -= 1;
            (200, r#"{"data":null,"error":null}"#.to_string())
        }
        ("POST", "/runners/claim") if live => match next_job(&mut state.jobs, &request.body) {
            Some(job) => (200, format!(r#"{{"data":{job},"error":null}}"#)),
            None => (200, r#"{"data":null,"error":null}"#.to_string()),
        },
        ("POST", path) if live && path.starts_with("/runners/jobs/") && path.ends_with("/findings") => {
            if state.findings_failures > 0 {
                state.findings_failures -= 1;
                return (503, r#"{"data":null,"error":{"code":"unavailable"}}"#.to_string());
            }
            let scan_id = path.trim_start_matches("/runners/jobs/").trim_end_matches("/findings").to_string();
            state.findings.push((scan_id, request.body.clone()));
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis();
            state.findings_at_ms.push(now);
            match state.findings_answer {
                Some(status @ (0 | 400..=599)) => (status, r#"{"data":null,"error":{"code":"conflict"}}"#.to_string()),
                _ => (200, format!(r#"{{"data":{{"accepted":{},"dropped":0}},"error":null}}"#, batch_of(&request.body).len())),
            }
        }
        ("POST", path) if live && path.starts_with("/runners/jobs/") && path.ends_with("/result") => {
            let scan_id = path.trim_start_matches("/runners/jobs/").trim_end_matches("/result").to_string();
            state.findings_before_result.push(state.findings.len());
            let ended =
                serde_json::from_str::<serde_json::Value>(&request.body).ok().and_then(|body| body["state"].as_str().map(str::to_string));
            if let Some(scan) = state.scans.iter_mut().find(|scan| scan["scanId"] == scan_id.as_str()) {
                scan["status"] = ended.unwrap_or_default().into();
            }
            state.results.push((scan_id, request.body.clone()));
            if state.remove_after_result {
                state.live.clear();
            }
            if state.spend_only {
                return (200, r#"{"data":{"accepted":true,"spendOnly":true},"error":null}"#.to_string());
            }
            (200, r#"{"data":{"ok":true},"error":null}"#.to_string())
        }
        _ => (REJECTED.0, REJECTED.1.to_string()),
    }
}

pub const SCOPE_REFUSED: &str = "This CLI access cannot do this";
const OTHER_ACCOUNT_REFUSED: &str = "This CLI access belongs to another account";

fn data(value: serde_json::Value) -> (u16, String) {
    (200, serde_json::json!({ "data": value, "error": null }).to_string())
}

fn refusal(status: u16, message: &str) -> (u16, String) {
    (status, serde_json::json!({ "data": null, "error": { "code": "refused", "message": message } }).to_string())
}

pub fn invalid(message: &str) -> (u16, String) {
    (400, serde_json::json!({ "data": null, "error": { "code": "VALIDATION_ERROR", "message": message } }).to_string())
}

pub fn text_problem(field: &str, value: &serde_json::Value, max: usize) -> Option<String> {
    let text = value.as_str().map(str::trim);
    match text {
        None => Some(format!("{field}: Invalid input: expected string, received undefined")),
        Some("") => Some(format!("{field}: Too small: expected string to have >=1 characters")),
        Some(text) if text.chars().count() > max => Some(format!("{field}: Too big: expected string to have <={max} characters")),
        Some(_) => None,
    }
}

pub fn branch_problem(name: &serde_json::Value) -> Option<String> {
    let text = name.as_str().unwrap_or_default();
    let mut chars = text.chars();
    let first_ok = chars.next().is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    let rest_ok = chars.clone().count() <= 99 && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '/' | '-'));
    (!(first_ok && rest_ok)).then(|| "name: Invalid string: must match pattern /^[\\w][\\w./-]{0,99}$/".to_string())
}

fn is_fingerprint(value: &serde_json::Value) -> bool {
    value.as_str().is_some_and(|text| text.len() == 64 && text.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f')))
}

fn triage_problems(body: &serde_json::Value) -> Option<String> {
    let mut problems: Vec<&str> = Vec::new();
    if body["repo"].as_str().is_none_or(str::is_empty) {
        problems.push("repo: Invalid input: expected string, received undefined");
    }
    if !is_fingerprint(&body["fingerprint"]) {
        problems.push("fingerprint: Invalid string: must match pattern /^[0-9a-f]{64}$/");
    }
    let status = body["status"].as_str().unwrap_or_default();
    if !["open", "fixed", "false_positive", "accepted_risk", "duplicate"].contains(&status) {
        problems.push("status: Invalid option");
    }
    if body["note"].as_str().is_some_and(|note| note.chars().count() > 2000) {
        problems.push("note: Too big: expected string to have <=2000 characters");
    }
    match &body["acceptDays"] {
        serde_json::Value::Null => {}
        days if !days.as_i64().is_some_and(|days| (1..=90).contains(&days)) => {
            problems.push("acceptDays: Invalid input: expected an integer from 1 to 90")
        }
        _ => {}
    }
    if problems.is_empty() {
        let accepting = status == "accepted_risk";
        let has_days = !body["acceptDays"].is_null();
        let duplicate = status == "duplicate";
        if !body["signalId"].is_null() && !accepting {
            problems.push("signalId: Only an accepted risk takes the Signal it was saved over");
        }
        if duplicate && body["duplicateOf"].is_null() {
            problems.push("duplicateOf: A duplicate needs the Finding it duplicates");
        } else if !duplicate && !body["duplicateOf"].is_null() {
            problems.push("duplicateOf: Only a duplicate takes a Finding it duplicates");
        }
        if accepting {
            if body["note"].as_str().is_none_or(|note| note.trim().is_empty()) {
                problems.push("note: An accepted risk needs a reason");
            }
            if !has_days {
                problems.push("acceptDays: An accepted risk needs a number of days");
            }
        } else if has_days {
            problems.push("acceptDays: Only an accepted risk takes days");
        }
    }
    (!problems.is_empty()).then(|| problems.join("; "))
}

fn accepted_until_of(days: i64) -> String {
    let (year, month, day) = (2026_i64, 11_i64, 28_i64);
    let shifted_year = if month <= 2 { year - 1 } else { year };
    let era = shifted_year.div_euclid(400);
    let year_of_era = shifted_year - era * 400;
    let day_of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    let z = era * 146_097 + day_of_era - 719_468 + days + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z - era * 146_097;
    let year_of_era = (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let out_day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let out_month = if shifted_month < 10 { shifted_month + 3 } else { shifted_month - 9 };
    let out_year = year_of_era + era * 400 + i64::from(out_month <= 2);
    format!("{out_year:04}-{out_month:02}-{out_day:02}T10:00:00.000Z")
}

fn query_value(query: &str, name: &str) -> Option<String> {
    query.split('&').find_map(|pair| pair.split_once('=').filter(|(key, _)| *key == name).map(|(_, value)| value.to_string()))
}

fn scope_rank(scope: &str) -> u8 {
    match scope {
        "admin" => 2,
        "start" => 1,
        _ => 0,
    }
}

fn route_scope(method: &str, segments: &[&str], removed_only: bool) -> Option<&'static str> {
    Some(match (method, segments) {
        ("GET", ["repos"]) if removed_only => "admin",
        ("GET", ["usage", "anthropic-key" | "signals"]) | ("PUT", ["usage", "anthropic-key" | "signals"]) => "admin",
        ("GET", ["findings", "comments" | "signals"]) => "start",
        ("GET", ["me" | "repos" | "projects" | "runners" | "scans" | "findings" | "files" | "usage"]) => "read",
        ("GET", ["repos", _] | ["scans", _]) => "read",
        ("GET", ["repos", _, "findings" | "verdict" | "archives"]) => "read",
        ("GET", ["scans", _, "diff" | "trace"] | ["scans", _, "files", _]) => "read",
        ("POST", ["scans"] | ["repos"] | ["findings", "comments"] | ["findings", "signals", "weak-reason"]) => "start",
        ("POST", ["scans", _, "stop" | "resume"] | ["repos", _, "branches" | "archives"] | ["projects", _, "cross-check"]) => "start",
        ("PUT", ["repos", _, "project-role"]) => "admin",
        ("POST", ["findings", "signals", _, "dismiss"]) => "start",
        ("PUT", ["findings", "triage"]) | ("PATCH", ["findings", "comments", _]) => "start",
        ("DELETE", ["repos", _, "archives", _] | ["findings", "comments", _]) => "start",
        ("POST", ["repos", _, "restore"] | ["projects"]) => "admin",
        ("PUT", ["repos", _, "project"]) | ("PATCH", ["repos", _] | ["projects", _] | ["usage", "budget"]) => "admin",
        ("DELETE", ["repos", _] | ["projects", _] | ["usage", "anthropic-key"]) => "admin",
        _ => return None,
    })
}

fn cli_answer(request: &Request, state: &mut State) -> (u16, String) {
    let token = request.bearer.clone().unwrap_or_default();
    let (route, query) = request.path.split_once('?').unwrap_or((request.path.as_str(), ""));
    if route == "/me" {
        state.access_calls.push(token.clone());
    }
    if !state.access_live.contains(&token) {
        return (REJECTED.0, REJECTED.1.to_string());
    }
    state.access_requests.push(format!("{} {}", request.method, request.path));
    if request.method == "POST" && (route == "/scans" || (route.starts_with("/scans/") && route.ends_with("/resume"))) {
        state.start_hints.push((route.to_string(), request.start_hint.clone()));
    }
    if request.method == "DELETE" && route == "/cli-access/me" {
        if state.access_revokes_fail {
            return refusal(503, "unavailable");
        }
        state.access_live.remove(&token);
        return (200, r#"{"data":{"revoked":true},"error":null}"#.to_string());
    }
    let scope = state.access_scopes.get(&token).cloned().unwrap_or_else(|| "start".to_string());
    let scope = scope.as_str();
    let segments: Vec<&str> = route.trim_matches('/').split('/').collect();
    let removed_only = query_value(query, "removed").as_deref() == Some("true");
    if let Some(needed) = route_scope(&request.method, &segments, removed_only) {
        if scope_rank(scope) < scope_rank(needed) {
            return refusal(403, SCOPE_REFUSED);
        }
    }
    if segments != ["me"] {
        match request.account.as_deref() {
            None => return refusal(400, "x-account-id: must be the ID of one of your accounts"),
            Some(account) if account != ACCOUNT_ID => return refusal(403, OTHER_ACCOUNT_REFUSED),
            Some(_) => {}
        }
    }
    if let Some(reply) = state.notes.answer(request, scope) {
        return reply;
    }
    if let Some(answer) = manage::answer(request, state, &segments, query) {
        return answer;
    }
    if let Some(answered) = usage_stub::answer(request, &segments, scope, &mut state.usage) {
        return answered;
    }
    let repo_of = |state: &State, id: &str| state.repos.iter().find(|repo| repo["id"] == id).cloned();
    match (request.method.as_str(), segments.as_slice()) {
        ("GET", ["me"]) => {
            let accounts =
                vec![serde_json::json!({ "id": ACCOUNT_ID, "name": ACCOUNT_NAME, "slug": "acme", "role": "admin", "roleLabel": "Admin" })];
            let mut me = serde_json::json!({
                "user": { "id": "user-1", "name": "Dev", "email": "" },
                "partyType": "person",
                "isSuperuser": false,
                "accounts": accounts,
            });
            if let Some(may) = state.may_record_decisions {
                me["cliAccess"] = serde_json::json!({ "mayRecordDecisions": may });
            }
            data(me)
        }
        ("GET", ["repos"]) => data(serde_json::json!({ "repos": state.repos })),
        ("GET", ["repos", id]) => match repo_of(state, id) {
            Some(mut repo) => {
                repo["branches"] = state.branches.get(*id).cloned().unwrap_or_default().into();
                repo["history"] = serde_json::json!([]);
                data(repo)
            }
            None => refusal(404, "Repo not found"),
        },
        ("GET", ["repos", id, "verdict"]) => {
            let commit = query_value(query, "commit").unwrap_or_default();
            match state.verdicts.get(&(id.to_string(), commit)) {
                Some(verdict) => data(verdict.clone()),
                None => refusal(404, "No verdict for that commit"),
            }
        }
        ("GET", ["projects"]) => data(serde_json::json!(state.projects)),
        ("GET", ["scans"]) => {
            let limit: usize = query_value(query, "limit").and_then(|limit| limit.parse().ok()).unwrap_or(50);
            let (repo_id, cursor) = (query_value(query, "repoId"), query_value(query, "cursor"));
            let mut scans: Vec<&serde_json::Value> = state
                .scans
                .iter()
                .filter(|scan| repo_id.as_ref().is_none_or(|id| scan["repoId"] == id.as_str()))
                .filter(|scan| cursor.as_ref().is_none_or(|after| scan["scanId"].as_str().unwrap_or_default() > after.as_str()))
                .collect();
            scans.sort_by_key(|scan| scan["scanId"].as_str().unwrap_or_default().to_string());
            let next = (scans.len() > limit).then(|| scans[limit - 1]["scanId"].clone());
            scans.truncate(limit);
            data(serde_json::json!({ "scans": scans, "nextCursor": next }))
        }
        ("GET", ["runners"]) => data(serde_json::json!(state.runners)),
        ("POST", ["repos"]) => {
            let body: serde_json::Value = serde_json::from_str(&request.body).unwrap_or_default();
            state.repo_posts.push(body.clone());
            if body["provider"] == "upload" {
                state.repos.push(upload_app_json(NEW_APP_ID, body["repo"].as_str().unwrap_or_default()));
            }
            data(serde_json::json!({ "id": NEW_APP_ID }))
        }
        ("PATCH", ["repos", id]) => {
            if let Some((status, message)) = state.rename_refusal.clone() {
                return refusal(status, &message);
            }
            let body: serde_json::Value = serde_json::from_str(&request.body).unwrap_or_default();
            let name = body["name"].as_str().unwrap_or_default().to_string();
            state.renames.push((id.to_string(), body));
            if let Some(app) = state.repos.iter_mut().find(|repo| repo["id"] == *id) {
                app["url"] = name.clone().into();
                app["canonical"] = name.to_lowercase().into();
            }
            data(serde_json::json!({ "id": id, "name": name }))
        }
        ("GET", ["repos", id, "archives"]) => match (repo_of(state, id), state.app_archives.get(*id)) {
            (None, None) => refusal(404, "Upload app not found"),
            (_, archives) => data(serde_json::json!({ "archives": archives.cloned().unwrap_or_default() })),
        },
        ("POST", ["repos", id, "archives"]) => {
            if let Some((status, message)) = state.archive_refusal.clone() {
                return refusal(status, &message);
            }
            state.archive_uploads.push(Upload {
                path: request.path.clone(),
                content_type: request.content_type.clone(),
                declared_length: request.declared_length,
                bytes: request.raw.clone(),
            });
            let number = state.archive_uploads.len();
            let archive = serde_json::json!({
                "id": format!("f000000{number}-0000-4000-8000-000000000000"),
                "repoId": id,
                "label": decoded(&query_value(query, "label").unwrap_or_default()),
                "sizeBytes": request.raw.len(),
                "contentSha256": format!("sha-of-{number}"),
                "uploadedAt": "2026-11-20T10:00:00.000Z",
            });
            state.app_archives.entry(id.to_string()).or_default().push(archive.clone());
            (201, serde_json::json!({ "data": archive, "error": null }).to_string())
        }
        ("DELETE", ["repos", id, "archives", archive_id]) => {
            let archives = state.app_archives.entry(id.to_string()).or_default();
            let Some(index) = archives.iter().position(|archive| archive["id"] == *archive_id) else {
                return refusal(404, "Zip not found");
            };
            archives.remove(index);
            state.archive_removals.push(archive_id.to_string());
            data(serde_json::json!({ "removed": true }))
        }
        ("POST", ["scans"]) => {
            if let Some((status, message)) = state.scan_start_refusal.clone() {
                return refusal(status, &message);
            }
            let body: serde_json::Value = serde_json::from_str(&request.body).unwrap_or_default();
            state.scan_posts.push(body.clone());
            let profile = body["profile"].as_str().unwrap_or("standard");
            let cap = body["max_budget_usd"].as_f64().unwrap_or(12.0);
            let mut scan = scan_json(NEW_SCAN_ID, "e1111111-1111-4111-8111-111111111111", "acme/widgets", "queued");
            scan["profile"] = profile.into();
            scan["maxBudgetUsd"] = cap.into();
            if body.get("scope_paths").is_some() {
                scan["partial"] = true.into();
            }
            if body.get("fix_check_of").is_some() {
                scan["verifyOnly"] = true.into();
            }
            state.scans.push(scan.clone());
            (201, serde_json::json!({ "data": scan, "error": null }).to_string())
        }
        ("GET", ["scans", id, "files", name]) => match (*name, state.reports.get(*id)) {
            ("REPORT.md", Some(report)) => (200, report.clone()),
            _ => refusal(404, "File not found"),
        },
        ("GET", ["scans", id]) if *id == NEW_SCAN_ID && !state.status_script.is_empty() => {
            let status =
                if state.status_script.len() > 1 { state.status_script.pop_front().unwrap() } else { state.status_script[0].clone() };
            let scan = state.scans.iter_mut().find(|scan| scan["scanId"] == NEW_SCAN_ID).expect("a Scan was started");
            scan["status"] = status.as_str().into();
            if matches!(status.as_str(), "succeeded" | "failed" | "stopped") {
                scan["finishedAt"] = "2026-11-20T10:30:00.000Z".into();
                scan["usage"] = serde_json::json!({ "costUsd": 3.25 });
            }
            if status == "failed" {
                scan["error"] = "The hunt phase failed".into();
            }
            data(scan.clone())
        }
        ("GET", ["scans", id]) => match state.scans.iter().find(|scan| scan["scanId"] == *id) {
            Some(scan) => data(scan.clone()),
            None => refusal(404, "Scan not found"),
        },
        ("GET", ["scans", id, "diff"]) => match state.result_diffs.get(*id) {
            Some(diff) => data(diff.clone()),
            None => refusal(404, "Scan not found"),
        },
        ("GET", ["findings"]) => {
            let limit: usize = query_value(query, "limit").and_then(|limit| limit.parse().ok()).unwrap_or(50);
            let offset: usize = query_value(query, "cursor").and_then(|cursor| cursor.parse().ok()).unwrap_or(0);
            let wanted = |name: &str| query_value(query, name).map(|value| decoded(&value));
            let (scan_id, repo, severity, status) = (wanted("scanId"), wanted("repo"), wanted("severity"), wanted("status"));
            let rows: Vec<&serde_json::Value> = state
                .result_findings
                .iter()
                .filter(|finding| scan_id.as_ref().is_none_or(|id| finding["scanId"] == id.as_str()))
                .filter(|finding| repo.as_ref().is_none_or(|url| url.ends_with(finding["repo"].as_str().unwrap_or("?"))))
                .filter(|finding| severity.as_ref().is_none_or(|severity| finding["severity"] == severity.as_str()))
                .filter(|finding| status.as_ref().is_none_or(|status| finding["status"] == status.as_str()))
                .collect();
            let page: Vec<&serde_json::Value> = rows.iter().skip(offset).take(limit).copied().collect();
            let next = (rows.len() > offset + limit).then(|| (offset + limit).to_string());
            let mut body = serde_json::json!({ "findings": page, "nextCursor": next });
            if let Some(scanned) = state.findings_scanned.filter(|_| scan_id.is_none()) {
                body["scanned"] = scanned.into();
            }
            data(body)
        }
        ("PUT", ["findings", "triage"]) => {
            if let Some((status, message)) = state.triage_refusal.clone() {
                return refusal(status, &message);
            }
            let body: serde_json::Value = serde_json::from_str(&request.body).unwrap_or_default();
            if state.triage_needs_note && body["note"].is_null() {
                let error = serde_json::json!({ "code": "FINDING_NEEDS_NOTE", "message": "Say what you checked" });
                return (400, serde_json::json!({ "data": null, "error": error }).to_string());
            }
            if let Some(message) = triage_problems(&body) {
                return invalid(&message);
            }
            state.triage_puts.push(body.clone());
            let accepted_until = body["acceptDays"].as_i64().map(accepted_until_of);
            let saved = serde_json::json!({
                "status": body["status"],
                "note": body["note"],
                "acceptedUntil": accepted_until,
                "duplicateOf": body["duplicateOf"],
                "updatedAt": "2026-11-28T10:00:00.000Z",
                "decidedBy": "user-1",
            });
            for finding in state.result_findings.iter_mut().filter(|finding| finding["fingerprint"] == body["fingerprint"]) {
                finding["triage"] = saved.clone();
            }
            data(saved)
        }
        ("POST", ["findings", "signals", "weak-reason"]) => {
            let body: serde_json::Value = serde_json::from_str(&request.body).unwrap_or_default();
            state.reason_checks.push(body.clone());
            let signal = state.weak_reason.then(|| {
                serde_json::json!({
                    "id": "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
                    "kind": "weak_reason",
                    "fingerprint": body["fingerprint"],
                    "relatedFingerprint": null,
                    "probability": 0.9,
                    "modelVersion": "m-1",
                    "createdAt": "2026-11-28T10:00:00.000Z",
                })
            });
            data(serde_json::json!({ "signal": signal }))
        }
        ("GET", ["scans", id, "trace"]) => {
            if !state.scans.iter().any(|scan| scan["scanId"] == *id) {
                return refusal(404, "Scan not found");
            }
            let empty = serde_json::json!({ "entries": [], "cursor": null, "candidateFindings": null });
            data(state.traces.get(*id).cloned().unwrap_or(empty))
        }
        ("POST", ["scans", id, "stop"]) => match state.scans.iter_mut().find(|scan| scan["scanId"] == *id) {
            Some(scan) if matches!(scan["status"].as_str(), Some("queued" | "running")) => {
                scan["status"] = "stopped".into();
                scan["finishedAt"] = "2026-11-20T10:06:00.000Z".into();
                data(scan.clone())
            }
            Some(_) => refusal(409, "The Scan has already finished"),
            None => refusal(404, "Scan not found"),
        },
        ("POST", ["scans", id, "resume"]) => {
            let Some(index) = state.scans.iter().position(|scan| scan["scanId"] == *id) else {
                return refusal(404, "Scan not found");
            };
            if !matches!(state.scans[index]["status"].as_str(), Some("stopped" | "failed")) {
                return refusal(400, "Only a stopped or failed Scan can be resumed");
            }
            let mut next = state.scans[index].clone();
            let new_id = format!("{id}-resumed");
            next["scanId"] = new_id.clone().into();
            next["status"] = "queued".into();
            next["resumesScanId"] = (*id).into();
            state.scans[index]["resumedByScanId"] = new_id.clone().into();
            state.scans.push(next);
            data(serde_json::json!({
                "scanId": new_id,
                "status": "queued",
                "skill": "full",
                "model": "claude-sonnet-5-5",
                "effort": "high",
                "profile": "standard",
                "maxBudgetUsd": 12,
            }))
        }
        _ => (REJECTED.0, REJECTED.1.to_string()),
    }
}

pub fn finding_json(scan_id: &str, repo: &str, severity: Option<&str>, status: &str, title: &str) -> serde_json::Value {
    serde_json::json!({
        "id": "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
        "scanId": scan_id,
        "repo": repo,
        "findingId": "F-1",
        "fingerprint": "ab".repeat(32),
        "status": status,
        "severity": severity,
        "title": title,
        "class": "injection",
        "file": "src/db.ts",
        "line": 12,
        "actor": "an anonymous visitor",
        "impact": "Reads any row",
        "evidence": "The query joins request text",
        "fix": "Use a parameter",
        "needs": null,
        "createdAt": "2026-11-20T10:05:00.000Z",
        "triage": null,
    })
}

pub const NEW_APP_ID: &str = "d1111111-1111-4111-8111-111111111111";

pub fn upload_app_json(id: &str, name: &str) -> serde_json::Value {
    let mut app = repo_json(id, "upload", None, &name.to_lowercase());
    app["url"] = name.into();
    app["defaultBranch"] = "upload".into();
    app["branchNames"] = serde_json::json!(["upload"]);
    app
}

pub fn archive_json(id: &str, repo_id: &str, label: &str) -> serde_json::Value {
    serde_json::json!({
        "id": id,
        "repoId": repo_id,
        "label": label,
        "sizeBytes": 2048,
        "contentSha256": "abc123",
        "uploadedAt": "2026-11-18T09:00:00.000Z",
    })
}

pub fn repo_json(id: &str, provider: &str, host: Option<&str>, canonical: &str) -> serde_json::Value {
    let url = match (provider, host) {
        ("github", _) => format!("https://github.com/{canonical}"),
        (_, Some(host)) => format!("https://{host}/{canonical}"),
        _ => canonical.to_string(),
    };
    serde_json::json!({
        "id": id,
        "provider": provider,
        "host": host,
        "url": url,
        "canonical": canonical,
        "isPrivate": false,
        "projectId": null,
        "defaultBranch": "main",
        "branchNames": ["main"],
        "scans": 0,
        "lastScanId": null,
        "lastScanStatus": null,
        "lastScanAt": null,
        "open": {
            "total": 0,
            "severity": { "critical": 0, "high": 0, "medium": 0, "low": 0, "informational": 0 },
            "needsValidation": 0,
            "regressed": 0,
            "unchecked": 0,
        },
    })
}

pub fn branch_json(name: &str, is_default: bool, latest_scan_id: Option<&str>, latest_commit: Option<&str>) -> serde_json::Value {
    serde_json::json!({
        "id": "3f1e2d4c-5b6a-4978-8a9b-0c1d2e3f4a5b",
        "name": name,
        "isDefault": is_default,
        "open": {
            "total": 0,
            "severity": { "critical": 0, "high": 0, "medium": 0, "low": 0, "informational": 0 },
            "needsValidation": 0,
            "regressed": 0,
            "unchecked": 0,
        },
        "latestScanId": latest_scan_id,
        "latestCommit": latest_commit,
        "latestScanAt": latest_scan_id.map(|_| "2026-11-20T10:00:00.000Z"),
        "fullScanId": null,
    })
}

pub fn scan_json(scan_id: &str, repo_id: &str, repo: &str, status: &str) -> serde_json::Value {
    serde_json::json!({
        "scanId": scan_id,
        "accountId": ACCOUNT_ID,
        "repo": repo,
        "repoId": repo_id,
        "skill": "full",
        "model": "claude-sonnet-5-5",
        "effort": "high",
        "profile": "standard",
        "maxBudgetUsd": 12,
        "branch": "main",
        "status": status,
        "createdAt": "2026-11-20T10:00:00.000Z",
        "updatedAt": "2026-11-20T10:05:00.000Z",
        "finishedAt": null,
        "error": null,
        "files": null,
    })
}

pub fn verdict_json(commit: &str, verdict: &str) -> serde_json::Value {
    serde_json::json!({
        "verdict": verdict,
        "basis": "ai_audit",
        "commit": commit,
        "reasons": if verdict == "pass" { serde_json::json!([]) } else { serde_json::json!([{ "code": "too_few_scans", "message": "One more full Scan is needed before this can pass." }]) },
        "scans": { "required": 2, "counted": 1, "ids": [] },
        "limits": { "critical": 0, "high": 0, "medium": 5 },
        "counts": { "critical": 0, "high": 1, "medium": 2, "low": 0, "informational": 0, "needsValidation": 1 },
        "open": [],
        "accepted": [],
        "dismissed": [],
    })
}

fn sweep_test_homes_older_than_an_hour() {
    static SWEPT: std::sync::Once = std::sync::Once::new();
    SWEPT.call_once(|| {
        let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) else { return };
        for entry in entries.flatten() {
            if !entry.file_name().to_string_lossy().starts_with("elise-test-") {
                continue;
            }
            let age = entry.metadata().and_then(|meta| meta.modified()).ok().and_then(|time| time.elapsed().ok());
            if age.is_some_and(|age| age > std::time::Duration::from_secs(3600)) {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    });
}

pub fn temp_home() -> PathBuf {
    sweep_test_homes_older_than_an_hour();
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!("elise-test-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst)));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

pub struct Output {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

pub struct Runner {
    pub home: PathBuf,
    pub url: String,
    pub env: Vec<(&'static str, String)>,
    pub cwd: Option<PathBuf>,
    engine: Arc<Mutex<State>>,
}

impl Runner {
    pub fn new(engine: &Engine) -> Runner {
        Runner {
            home: temp_home(),
            url: engine.url.clone(),
            env: vec![
                ("ELISE_LOGIN_CHECK_MS", "50".to_string()),
                ("ELISE_JOB_CHECK_MS", "200".to_string()),
                ("ELISE_SCAN_POLL_MS", "50".to_string()),
                ("ELISE_SCAN_CLAIM_MS", "50".to_string()),
                ("ELISE_OLD_FLOW", "1".to_string()),
            ],
            cwd: None,
            engine: engine.state.clone(),
        }
    }

    pub fn claude_config(&self) -> PathBuf {
        self.home.join("claude-config")
    }

    pub fn new_flow(&mut self) {
        self.env.retain(|(name, _)| *name != "ELISE_OLD_FLOW");
    }
}

impl Drop for Runner {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.home);
    }
}

impl Runner {
    pub fn run(&self, args: &[&str], stdin: &str) -> Output {
        let output = self.run_allowing_token(args, stdin);
        for token in issued_tokens(&self.engine.lock().unwrap()) {
            assert!(
                !output.stdout.contains(&token) && !output.stderr.contains(&token),
                "a token leaked into the output of {args:?}:\n{}\n{}",
                output.stdout,
                output.stderr
            );
        }
        output
    }

    pub fn run_allowing_token(&self, args: &[&str], stdin: &str) -> Output {
        let mut child = self.command(args).spawn().expect("the elise binary starts");
        let _ = child.stdin.take().unwrap().write_all(stdin.as_bytes());
        let output = child.wait_with_output().unwrap();
        Output {
            code: output.status.code().expect("the program exited, not killed"),
            stdout: String::from_utf8(output.stdout).unwrap(),
            stderr: String::from_utf8(output.stderr).unwrap(),
        }
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_elise"));
        command
            .args(args)
            .env_remove("ELISE_RUNNER_TOKEN")
            .env_remove("ELISE_TOKEN")
            .env_remove("NO_COLOR")
            .env_remove("CLAUDECODE")
            .env_remove("GEMINI_CLI")
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_INDEX_FILE")
            .env_remove("GIT_PREFIX")
            .env_remove("SSH_CONNECTION")
            .env_remove("DISPLAY")
            .env_remove("WAYLAND_DISPLAY")
            .env("ELISE_RUNNER_HOME", &self.home)
            .env("ELISE_ENGINE_URL", &self.url)
            .env("CLAUDE_CONFIG_DIR", self.home.join("claude-config"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for (name, value) in &self.env {
            command.env(name, value);
        }
        if let Some(cwd) = &self.cwd {
            command.current_dir(cwd);
        }
        command
    }

    pub fn start(&self, args: &[&str]) -> Running {
        let mut child = self.command(args).spawn().expect("the elise binary starts");
        let collect = |mut pipe: Box<dyn Read + Send>| {
            let text = Arc::new(Mutex::new(String::new()));
            let shared = text.clone();
            std::thread::spawn(move || {
                let mut chunk = [0; 4096];
                while let Ok(read) = pipe.read(&mut chunk) {
                    if read == 0 {
                        break;
                    }
                    shared.lock().unwrap().push_str(&String::from_utf8_lossy(&chunk[..read]));
                }
            });
            text
        };
        let stdout = collect(Box::new(child.stdout.take().unwrap()));
        let stderr = collect(Box::new(child.stderr.take().unwrap()));
        Running { child, stdout, stderr, engine: self.engine.clone() }
    }

    pub fn home_files(&self) -> Vec<PathBuf> {
        std::fs::read_dir(&self.home)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| *path != self.work_root() && *path != self.home.join("logs"))
            .collect()
    }

    pub fn work_root(&self) -> PathBuf {
        self.home.join("work")
    }

    pub fn stub_browser(&mut self) -> Browser {
        let root = temp_home();
        let (bin, record) = (root.join("bin"), root.join("opened"));
        std::fs::create_dir_all(&bin).unwrap();
        for opener in ["open", "xdg-open"] {
            install_stub(&bin, opener);
        }
        self.env.push(("PATH", path_with(&bin, system_path())));
        self.env.push(("DISPLAY", ":0".to_string()));
        Browser { record }
    }

    pub fn stub_tools(&mut self, tools: &[&str]) -> Stubs {
        self.stub_tool_folder(tools, true)
    }

    pub fn stub_tools_without_git(&mut self, tools: &[&str]) -> Stubs {
        self.stub_tool_folder(tools, false)
    }

    fn stub_tool_folder(&mut self, tools: &[&str], with_git: bool) -> Stubs {
        let root = temp_home();
        let (bin, record, tmp) = (root.join("bin"), root.join("record"), root.join("tmp"));
        for dir in [&bin, &record, &tmp] {
            std::fs::create_dir_all(dir).unwrap();
        }
        if with_git {
            install_stub(&bin, "git");
        }
        for tool in tools {
            assert!(["claude", "opencode", "node", "real-node"].contains(tool), "no stub for {tool}");
            if *tool == "real-node" {
                install_real_node(&bin);
            } else {
                install_stub(&bin, tool);
            }
        }
        let rest = if with_git { system_path() } else { vec![] };
        self.env.push(("PATH", path_with(&bin, rest)));
        for name in ["TMPDIR", "TEMP", "TMP"] {
            self.env.push((name, tmp.display().to_string()));
        }
        self.env.push(("ELISE_RUNNER_OLD_WORK", tmp.display().to_string()));
        Stubs { record, tmp, work: self.work_root() }
    }
}

pub struct Running {
    child: std::process::Child,
    stdout: Arc<Mutex<String>>,
    stderr: Arc<Mutex<String>>,
    engine: Arc<Mutex<State>>,
}

impl Running {
    pub fn wait_for_output(&self, text: &str) {
        let ready = until(|| self.stdout.lock().unwrap().contains(text));
        assert!(ready, "no {text:?} in the output: {}", self.stdout.lock().unwrap());
    }

    pub fn wait_for_error_output(&self, text: &str) {
        let ready = until(|| self.stderr.lock().unwrap().contains(text));
        assert!(ready, "no {text:?} in the error output: {}", self.stderr.lock().unwrap());
    }

    #[cfg(unix)]
    pub fn signal(&self, name: &str) {
        let sent = Command::new("kill").args(["-s", name, &self.child.id().to_string()]).status().unwrap();
        assert!(sent.success(), "kill -s {name} failed");
    }

    pub fn kill(mut self) {
        self.child.kill().expect("the program can be killed");
        self.child.wait().expect("the killed program ends");
    }

    pub fn finish(mut self) -> Output {
        let mut status = None;
        until(|| {
            status = self.child.try_wait().unwrap();
            status.is_some()
        });
        let Some(status) = status else {
            let _ = self.child.kill();
            panic!("the program did not exit: {}{}", self.stdout.lock().unwrap(), self.stderr.lock().unwrap());
        };
        std::thread::sleep(std::time::Duration::from_millis(100));
        let output = Output {
            code: status.code().expect("the program exited, not killed"),
            stdout: self.stdout.lock().unwrap().clone(),
            stderr: self.stderr.lock().unwrap().clone(),
        };
        for token in issued_tokens(&self.engine.lock().unwrap()) {
            assert!(!output.stdout.contains(&token) && !output.stderr.contains(&token), "a token leaked into the output");
        }
        output
    }
}

#[cfg(unix)]
pub fn run_a_cross_check(args: &[&str], answer: serde_json::Value) -> Output {
    let output = run_a_cross_check_answered(args, answer, None);
    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    output
}

#[cfg(unix)]
pub fn run_a_cross_check_answered(args: &[&str], answer: serde_json::Value, reply: Option<(u16, &str)>) -> Output {
    run_a_cross_check_with_env(args, answer, reply, &[])
}

#[cfg(unix)]
pub fn run_a_cross_check_with_env(
    args: &[&str],
    answer: serde_json::Value,
    reply: Option<(u16, &str)>,
    env: &[(&'static str, &str)],
) -> Output {
    let engine = Engine::start();
    engine.state.lock().unwrap().cross_check_result_answer = reply.map(|(status, body)| (status, body.to_string()));
    let mut runner = Runner::new(&engine);
    let paired = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(paired.code, 0, "{}{}", paired.stdout, paired.stderr);
    let stubs = runner.stub_tools(&["claude", "node"]);
    stubs.script_agents(&[serde_json::json!({ "when": [], "answer": answer })]);
    let home = stubs.tmp.join("home");
    for name in ["web", "api"] {
        let git = home.join("code").join(name).join(".git");
        std::fs::create_dir_all(&git).unwrap();
        std::fs::write(git.join("config"), format!("[remote \"origin\"]\n\turl = https://github.com/acme/{name}\n")).unwrap();
    }
    runner.env.push(("HOME", home.display().to_string()));
    runner.env.extend(env.iter().map(|(name, value)| (*name, value.to_string())));
    let findings = ["fp-1", "fp-2", "fp-3"].map(|print| serde_json::json!({ "fingerprint": print }));
    engine.queue_cross_check(serde_json::json!({
        "jobId": "cc_1", "projectId": "33333333-3333-4333-8333-333333333333", "projectName": "Shop",
        "repos": [
            { "repoId": "web", "repo": "https://github.com/acme/web", "role": "frontend", "findings": findings },
            { "repoId": "api", "repo": "https://github.com/acme/api", "role": "api", "findings": [] }
        ],
        "model": "m", "effort": "e", "maxBudgetUsd": 3.0
    }));
    runner.run(args, "")
}

pub fn until(mut done: impl FnMut() -> bool) -> bool {
    for _ in 0..600 {
        if done() {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    false
}

#[cfg(unix)]
pub fn alive(pid: u32) -> bool {
    Command::new("kill").args(["-0", &pid.to_string()]).stderr(Stdio::null()).status().unwrap().success()
}

#[cfg(windows)]
pub fn alive(pid: u32) -> bool {
    let listed = Command::new("tasklist").args(["/FI", &format!("PID eq {pid}"), "/NH"]).output().unwrap();
    String::from_utf8_lossy(&listed.stdout).split_whitespace().any(|word| word == pid.to_string())
}

pub struct Browser {
    record: PathBuf,
}

impl Browser {
    pub fn opened(&self) -> Vec<String> {
        std::fs::read_to_string(&self.record).unwrap_or_default().lines().map(str::to_string).collect()
    }

    pub fn wait_for_a_call(&self) {
        let called = until(|| !self.opened().is_empty());
        assert!(called, "the browser was never opened");
    }
}

pub struct AgentRunGiven {
    pub args: Vec<String>,
    pub claude_ai_connectors: String,
    pub short_cache: String,
    pub prompt: String,
}

impl AgentRunGiven {
    pub fn value_of(&self, option: &str) -> Option<&str> {
        let at = self.args.iter().position(|arg| arg == option)?;
        self.args.get(at + 1).map(String::as_str)
    }

    pub fn has(&self, option: &str) -> bool {
        self.args.iter().any(|arg| arg == option)
    }
}

pub struct Stubs {
    pub record: PathBuf,
    pub tmp: PathBuf,
    work: PathBuf,
}

impl Stubs {
    // What git was asked to do, one call per line.
    pub fn git_calls(&self) -> String {
        std::fs::read_to_string(self.record.join("git.txt")).unwrap_or_default()
    }

    pub fn sign_claude_out(&self) {
        std::fs::write(self.record.join("claude-signed-out"), "").unwrap();
    }

    pub fn script_hunt(&self, updates: &serde_json::Value, candidates: &serde_json::Value) {
        std::fs::write(self.record.join("hunt-updates.json"), updates.to_string()).unwrap();
        std::fs::write(self.record.join("hunt-candidates.json"), candidates.to_string()).unwrap();
    }

    pub fn repo_file(&self, path: &str, text: &str) {
        use std::io::Write;
        let mut files = std::fs::OpenOptions::new().create(true).append(true).open(self.record.join("repo-files.jsonl")).unwrap();
        writeln!(files, "{}", serde_json::json!({ "path": path, "text": text })).unwrap();
    }

    pub fn repo_symlink(&self, path: &str, to: &str) {
        use std::io::Write;
        let mut files = std::fs::OpenOptions::new().create(true).append(true).open(self.record.join("repo-files.jsonl")).unwrap();
        writeln!(files, "{}", serde_json::json!({ "path": path, "linkTo": to })).unwrap();
    }

    pub fn opencode_runs(&self) -> Vec<serde_json::Value> {
        let text = std::fs::read_to_string(self.record.join("opencode-runs.jsonl")).unwrap_or_default();
        text.lines().map(|line| serde_json::from_str(line).expect("a recorded run is JSON")).collect()
    }

    pub fn opencode_says(&self, file: &str, text: &str) {
        std::fs::write(self.record.join(format!("opencode-{file}")), text).unwrap();
    }

    pub fn script_diff(&self, text: &str) {
        std::fs::write(self.record.join("diff-output.txt"), text).unwrap();
    }

    pub fn script_agents(&self, rules: &[serde_json::Value]) {
        std::fs::write(self.record.join("agent-script.json"), serde_json::Value::from(rules.to_vec()).to_string()).unwrap();
    }

    pub fn agent_events(&self) -> Vec<serde_json::Value> {
        let text = std::fs::read_to_string(self.record.join("agent-events.jsonl")).unwrap_or_default();
        text.lines().map(|line| serde_json::from_str(line).expect("a recorded event is JSON")).collect()
    }

    pub fn claude_lacks(&self, option: &str) {
        std::fs::write(self.record.join("claude-lacks"), option).unwrap();
    }

    pub fn claude_version(&self, version: &str) {
        std::fs::write(self.record.join("claude-version"), version).unwrap();
    }

    pub fn agent_runs(&self) -> Vec<AgentRunGiven> {
        let text = std::fs::read_to_string(self.record.join("claude-runs.jsonl")).unwrap_or_default();
        text.lines()
            .map(|line| {
                let run: serde_json::Value = serde_json::from_str(line).expect("a recorded run is JSON");
                AgentRunGiven {
                    args: run["args"].as_array().unwrap().iter().map(|arg| arg.as_str().unwrap().to_string()).collect(),
                    claude_ai_connectors: run["claudeAiConnectors"].as_str().unwrap().to_string(),
                    short_cache: run["shortCache"].as_str().unwrap().to_string(),
                    prompt: run["prompt"].as_str().unwrap().to_string(),
                }
            })
            .collect()
    }

    pub fn fail_branch_list(&self, stderr: &str) {
        std::fs::write(self.record.join("ls-remote.stderr"), stderr).unwrap();
    }

    pub fn git_config(&self) -> String {
        std::fs::read_to_string(self.record.join("git-config.txt")).unwrap_or_default()
    }

    pub fn git_helper_answers(&self) -> String {
        std::fs::read_to_string(self.record.join("git-helper.txt")).unwrap_or_default()
    }

    pub fn rehunt_prompt(&self) -> String {
        std::fs::read_to_string(self.record.join("rehunt-prompt.txt")).unwrap_or_default()
    }

    pub fn reverify_prompt(&self) -> String {
        std::fs::read_to_string(self.record.join("reverify-prompt.txt")).unwrap_or_default()
    }

    pub fn repair_prompt(&self) -> String {
        std::fs::read_to_string(self.record.join("repair-prompt.txt")).unwrap_or_default()
    }

    pub fn work_folder(&self, scan_id: &str) -> PathBuf {
        self.work.join(format!("eliselab-runner-{scan_id}"))
    }

    pub fn waiting_agents(&self, count: usize) -> Vec<u32> {
        let file = self.record.join("waiting-all.txt");
        let read =
            || std::fs::read_to_string(&file).unwrap_or_default().lines().filter_map(|line| line.trim().parse().ok()).collect::<Vec<u32>>();
        let ready = until(|| read().len() >= count);
        assert!(ready, "fewer than {count} stub agents started waiting");
        read()
    }

    pub fn waiting_agent(&self) -> u32 {
        let file = self.record.join("waiting.pid");
        let ready = until(|| file.is_file());
        assert!(ready, "the stub claude never started waiting");
        std::fs::read_to_string(file).unwrap().trim().parse().unwrap()
    }
}

fn install_stub(bin: &std::path::Path, tool: &str) {
    std::fs::copy(env!("CARGO_BIN_EXE_elise-stub-tool"), bin.join(format!("{tool}{}", std::env::consts::EXE_SUFFIX))).unwrap();
}

fn install_real_node(bin: &std::path::Path) {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let node = std::env::split_paths(&path)
        .map(|folder| folder.join(format!("node{}", std::env::consts::EXE_SUFFIX)))
        .find(|candidate| candidate.is_file())
        .expect("a test with the real validators needs node on PATH");
    let target = bin.join(format!("node{}", std::env::consts::EXE_SUFFIX));
    #[cfg(unix)]
    std::os::unix::fs::symlink(&node, &target).unwrap();
    #[cfg(not(unix))]
    std::fs::copy(&node, &target).unwrap();
}

fn system_path() -> Vec<PathBuf> {
    if cfg!(unix) {
        vec!["/usr/bin".into(), "/bin".into()]
    } else {
        vec![r"C:\Program Files\Git\usr\bin".into(), r"C:\Program Files\Git\bin".into()]
    }
}

fn path_with(first: &std::path::Path, rest: Vec<PathBuf>) -> String {
    std::env::join_paths(std::iter::once(first.to_path_buf()).chain(rest)).unwrap().to_string_lossy().into_owned()
}
