use crate::browser;
use crate::json;
use crate::skill;
use crate::store::{settings_file, Store, CLI_ACCESS_VARIABLE, TOKEN_VARIABLE};
use crate::tools::Skill;
use crate::work;
use crate::Exit;
use elise_runner_core::cli_access::{self, AccessStatus};
use elise_runner_core::git_access;
use elise_runner_core::login::{self, LoginError, Waited};
use elise_runner_core::pairing::{self, Replaced, RunnerError, RunnerStatus};
use elise_runner_core::providers::Settings;
use elise_runner_core::scan::{self, Claimed, EndedJob, Event, Job, JobEnd, Stop, Stopper};
use std::collections::HashMap;
use std::future::{poll_fn, Future};
use std::io::{BufRead, Write};
use std::pin::Pin;
use std::sync::Mutex;
use std::task::Poll;
use std::time::{Duration, Instant};
use tokio::time::sleep;

const TOKEN_WARNING: &str = "\
The line above is this Runner's token. It is a credential: anyone who has it can claim Scans as
this Runner until the Runner is removed in Elise. Copies stay wherever it is pasted (shell history,
CI variables, container settings).";

pub fn fail(json: bool, exit: Exit, code: &str, message: &str, next: &str) -> Exit {
    eprintln!("{message}");
    fail_quietly(json, exit, code, message, next)
}

fn fail_quietly(json: bool, exit: Exit, code: &str, message: &str, next: &str) -> Exit {
    if json {
        return json::emit(exit, serde_json::json!({}), Some(json::Failure { code, message, next, retry: None }));
    }
    exit
}

fn token_place(store: &Store) -> &'static str {
    store.runner.place_name()
}

pub async fn pair(store: &Store, code: &str, yes: bool, print_token: bool, interactive: bool, json: bool) -> Exit {
    if !yes && !interactive {
        let message = "`pair` asks before it connects this computer, and no question can be asked here. Add `--yes` to accept.";
        return fail(json, Exit::Usage, "needs_yes", message, "elise pair <code> --yes");
    }
    let say = |line: &str| {
        if print_token {
            eprintln!("{line}");
        } else {
            json::say(json, line);
        }
    };
    if !print_token && store.is_read_only() {
        let message = format!(
            "The token comes from {TOKEN_VARIABLE}, which elise does not manage. \
             Unset it to pair this computer, or use `pair <code> --print-token` to get a token for it."
        );
        return fail(json, Exit::Error, "read_only_token", &message, "elise pair <code> --print-token");
    }

    let previous = if print_token { None } else { earlier_runner(store, &say).await };

    let enrolled = match pairing::enroll(code).await {
        Ok(enrolled) => enrolled,
        Err(RunnerError::InvalidCode) => {
            let message = "That pairing code is wrong, already used or expired. Make a new one in Elise.";
            return fail(
                json,
                Exit::Error,
                "invalid_code",
                message,
                "Make a new code in Elise (Add a Runner), then run `elise pair <code>`",
            );
        }
        Err(_) => {
            let message = "Could not reach Elise. Check the connection and try again.";
            return fail(json, Exit::Offline, "offline", message, "elise pair <code>");
        }
    };
    say(&format!("Account: {}\nRunner:  {}", enrolled.account_name, enrolled.name));
    if let Some(previous) = &previous {
        say(&format!("This computer is already paired as {previous}. Pairing replaces it."));
    }

    if !yes && !confirm(&format!("Connect this computer to {} as \"{}\"?", enrolled.account_name, enrolled.name)) {
        pairing::decline(enrolled).await;
        say("Not paired. Elise was told to drop the token it issued.");
        return fail_quietly(
            json,
            Exit::Error,
            "declined",
            "Not paired. Elise was told to drop the token it issued.",
            "elise pair <code> --yes",
        );
    }

    if print_token {
        let (name, account_name) = (enrolled.name.clone(), enrolled.account_name.clone());
        let token = enrolled.into_token();
        if json {
            let fields = serde_json::json!({ "account": account_name, "runner": name, "token": token });
            json::emit(Exit::Ok, fields, None);
        } else {
            println!("{token}");
        }
        eprintln!("{TOKEN_WARNING}");
        return Exit::Ok;
    }

    let (name, account_name) = (enrolled.name.clone(), enrolled.account_name.clone());
    match pairing::accept_replacing(store.tokens(), enrolled).await {
        Ok((_, replaced)) => {
            say(&format!("Paired as \"{name}\" in {account_name}. The token is kept in {}.", store.describe()));
            if replaced == Replaced::StillLive {
                eprintln!(
                    "Could not reach Elise to revoke the token of {}. Remove that Runner in Elise's Runners list.",
                    previous.as_deref().unwrap_or("this computer's earlier Runner")
                );
            }
            if json {
                let fields = serde_json::json!({ "account": account_name, "runner": name, "tokenPlace": token_place(store) });
                return json::emit(Exit::Ok, fields, None);
            }
            Exit::Ok
        }
        Err(_) => {
            let message = format!("The token could not be saved in {}. Elise was told to drop it.", store.describe());
            fail(json, Exit::Error, "save_failed", &message, "elise pair <code>")
        }
    }
}

async fn earlier_runner(store: &Store, say: &dyn Fn(&str)) -> Option<String> {
    store.tokens().token()?;
    match pairing::status(store.tokens()).await {
        RunnerStatus::Connected { name, account_name } => Some(format!("\"{name}\" in {account_name}")),
        RunnerStatus::Revoked => {
            say("This computer's old token was no longer valid in Elise, so it was removed.");
            None
        }
        _ => Some("this computer's earlier Runner".to_string()),
    }
}

pub async fn login(store: &Store, no_browser: bool, json: bool) -> Exit {
    if store.is_read_only() {
        let message = format!(
            "The token comes from {TOKEN_VARIABLE}, which elise does not manage. \
             Unset it to log in this computer."
        );
        return fail(json, Exit::Error, "read_only_token", &message, "unset ELISE_RUNNER_TOKEN, then run `elise login`");
    }
    let Some(stop) = stop_on_signal("Login cancelled.") else {
        let message = "Could not listen for Ctrl-C and stop signals, so the login could not be cancelled.";
        return fail(json, Exit::Error, "no_signals", message, "elise login");
    };
    let say = |line: &str| json::say(json, line);
    let previous = earlier_runner(store, &say).await;
    if let Some(previous) = &previous {
        say(&format!("This computer is already paired as {previous}. Choosing to run Scans on this computer replaces it."));
    }

    let started = match login::start(env!("CARGO_PKG_VERSION")).await {
        Ok(started) => started,
        Err(LoginError::Unsupported) => {
            let message = "This Elise does not support login yet; use `elise pair <code>`.";
            return fail(json, Exit::Error, "unsupported", message, "elise pair <code>");
        }
        Err(LoginError::Unreachable) => {
            let message = "Could not reach Elise. Check the connection and try again.";
            return fail(json, Exit::Offline, "offline", message, "elise login");
        }
    };
    say(&format!("Open this link and approve this computer in Elise:\n  {}\nCode: {}", started.verification_url, started.user_code));
    if !no_browser {
        browser::open(&started.verification_url);
    }
    say("Waiting for approval. Stop with Ctrl-C.");

    let approval = match login::wait(&started, &stop).await {
        Waited::Approved(approval) => approval,
        Waited::Cancelled => return fail_quietly(json, Exit::Error, "cancelled", "Login cancelled.", "elise login"),
        Waited::Expired => return fail(json, Exit::Error, "expired", "The code expired; run `elise login` again.", "elise login"),
        Waited::Denied => return fail(json, Exit::Error, "denied", "The request was denied in Elise.", "elise login"),
        Waited::Refused => {
            return fail(json, Exit::Error, "refused", "Elise did not accept this login. Run `elise login` again.", "elise login");
        }
    };

    let account_name = approval.account_name;
    let mut fields = serde_json::json!({ "account": account_name });
    let mut runner_token_saved = false;
    let next_step = |runner_token_saved: bool| {
        if runner_token_saved {
            say("Now run `elise run` and keep it open.");
        }
    };
    if let Some(enrolled) = approval.runner {
        let name = enrolled.name.clone();
        match pairing::accept_replacing(store.tokens(), enrolled).await {
            Ok((_, replaced)) => {
                runner_token_saved = true;
                say(&format!("Logged in as Runner \"{name}\" in {account_name}. The Runner token is kept in {}.", store.describe()));
                if replaced == Replaced::StillLive {
                    eprintln!(
                        "Could not reach Elise to revoke the token of {}. Remove that Runner in Elise's Runners list.",
                        previous.as_deref().unwrap_or("this computer's earlier Runner")
                    );
                }
                fields["runner"] = name.into();
                fields["tokenPlace"] = store.runner.place_name().into();
            }
            Err(_) => {
                let message = format!("The token could not be saved in {}. Elise was told to drop it.", store.describe());
                return fail(json, Exit::Error, "save_failed", &message, "elise login");
            }
        }
    }
    if let Some(grant) = approval.cli_access {
        let previous_access = store.cli_access();
        if store.access.is_read_only() {
            eprintln!(
                "{CLI_ACCESS_VARIABLE} is set, so the new CLI access was not saved here. Revoke \"{}\" in Elise's Runners list, or unset the variable and log in again.",
                grant.name
            );
            fields["cliAccess"] = serde_json::json!({ "stored": false, "scope": grant.scope });
        } else if cli_access::save(store.access.tokens(), &grant).is_err() {
            let message = format!(
                "The CLI access could not be saved in {}. Revoke \"{}\" in Elise's Runners list.",
                store.access.describe(),
                grant.name
            );
            let exit = fail(json, Exit::Error, "save_failed", &message, "elise login");
            next_step(runner_token_saved);
            return exit;
        } else {
            say(&format!("CLI access ({}) for {account_name} is kept in {}.", grant.scope, store.access.describe()));
            fields["cliAccess"] = serde_json::json!({ "stored": true, "scope": grant.scope, "place": store.access.place_name() });
            if let Some(old) = previous_access {
                if !cli_access::revoke(&old).await {
                    let other_account = match &old.account {
                        Some(account) if grant.account_id.as_ref() != Some(account) => format!(" of the Account with ID {account}"),
                        _ => String::new(),
                    };
                    eprintln!(
                        "Could not revoke the CLI access this computer held before, so it is still valid. Revoke it in the Runners list{other_account} in Elise."
                    );
                }
            }
        }
    }
    say("To let a coding agent such as Claude Code use `elise`, run `elise skill install`.");
    next_step(runner_token_saved);
    if json {
        return json::emit(Exit::Ok, fields, None);
    }
    Exit::Ok
}

pub fn confirm(question: &str) -> bool {
    eprint!("{question} [y/N] ");
    let _ = std::io::stderr().flush();
    let mut answer = String::new();
    if std::io::stdin().lock().read_line(&mut answer).is_err() {
        return false;
    }
    matches!(answer.trim().to_ascii_lowercase().as_str(), "y" | "yes")
}

pub async fn status(store: &Store, json: bool) -> Exit {
    let mut connection = connection_status(store).await;
    let access = cli_access::status(store.access.tokens(), store.access.is_read_only()).await;
    let (access_line, access_json) = describe_access(store, &access);
    if connection.state == "unpaired" && matches!(access, AccessStatus::Valid { .. }) {
        connection.exit = Exit::Ok;
        connection.next = None;
        connection.line = "no Runner token: this computer does not run Scans. Pair with `elise login`.".to_string();
    }
    json::say(json, &connection.line);
    json::say(json, &access_line);
    let kept: Vec<_> = work::kept().into_iter().filter(|folder| !folder.in_use).collect();
    if !kept.is_empty() {
        let heading = format!(
            "Kept work folders (a failed or stopped Scan leaves one for {} days; `elise work remove <scan-id>` deletes it sooner):",
            scan::KEPT_DAYS
        );
        json::say(json, &heading);
        for folder in &kept {
            json::say(json, &format!("  Scan {}: {}\n    {}", folder.scan_id, work::state(folder), folder.path.display()));
        }
    }
    if json {
        let folders: Vec<serde_json::Value> = kept
            .iter()
            .map(|folder| {
                serde_json::json!({
                    "scanId": folder.scan_id,
                    "path": folder.path.display().to_string(),
                    "resumable": folder.done.is_some(),
                    "phases": folder.done.clone().unwrap_or_default(),
                })
            })
            .collect();
        let runner_held = connection.state != "unpaired" && connection.state != "revoked";
        let mut fields = serde_json::json!({
            "state": connection.state,
            "runnerTokenHeld": runner_held,
            "tokenPlace": token_place(store),
            "cliAccess": access_json,
            "folders": folders,
        });
        if let Some((name, account_name)) = &connection.runner {
            fields["runner"] = name.as_str().into();
            fields["account"] = account_name.as_str().into();
        }
        let failure = connection.next.map(|next| json::Failure { code: connection.state, message: &connection.line, next, retry: None });
        return json::emit(connection.exit, fields, failure);
    }
    connection.exit
}

pub fn resume(scan_id: &str, json: bool) -> Exit {
    match scan::check_kept(scan_id) {
        Ok(done) => {
            let held =
                if done.is_empty() { "no finished Phase yet".to_string() } else { format!("the finished Phases {}", done.join(", ")) };
            json::say(
                json,
                &format!("Scan {scan_id}'s work folder holds {held} and can be resumed. Press Resume on that Scan in Elise; `elise run` on this computer then claims it."),
            );
            if json {
                return json::emit(Exit::Ok, serde_json::json!({ "scanId": scan_id, "resumable": true, "phases": done }), None);
            }
            Exit::Ok
        }
        Err(why) => {
            eprintln!("{why}");
            if json {
                let fields = serde_json::json!({ "scanId": scan_id, "resumable": false, "phases": [] });
                let failure = json::Failure { code: "not_resumable", message: &why, next: "elise status", retry: None };
                return json::emit(Exit::Error, fields, Some(failure));
            }
            Exit::Error
        }
    }
}

fn describe_access(store: &Store, access: &AccessStatus) -> (String, serde_json::Value) {
    let place = store.access.describe();
    let scope_text = |scope: &Option<String>| scope.as_deref().map(|scope| format!(" ({scope})")).unwrap_or_default();
    match access {
        AccessStatus::None => (
            format!("CLI access: none in {place}. `elise login` can add it."),
            serde_json::json!({ "held": false, "state": "none", "scope": null, "place": null }),
        ),
        AccessStatus::Valid { scope, may_record_decisions } => {
            let decisions = match may_record_decisions {
                Some(true) => ". It may record decisions.",
                Some(false) => ". It may not record decisions.",
                None => "",
            };
            (
                format!("CLI access{}: held, in {place}{decisions}", scope_text(scope)),
                serde_json::json!({
                    "held": true, "state": "valid", "scope": scope, "place": store.access.place_name(),
                    "mayRecordDecisions": may_record_decisions,
                }),
            )
        }
        AccessStatus::Offline { scope } => (
            format!("CLI access{}: held, in {place}, but Elise could not be reached to check it", scope_text(scope)),
            serde_json::json!({ "held": true, "state": "offline", "scope": scope, "place": store.access.place_name() }),
        ),
        AccessStatus::Revoked => {
            let forgotten = if store.access.is_read_only() { String::new() } else { " and was removed".to_string() };
            (
                format!("CLI access: Elise rejected the token in {place}{forgotten}. Run `elise login` to get a new one."),
                serde_json::json!({ "held": false, "state": "revoked", "scope": null, "place": null }),
            )
        }
    }
}

struct Connection {
    exit: Exit,
    state: &'static str,
    line: String,
    runner: Option<(String, String)>,
    next: Option<&'static str>,
}

async fn connection_status(store: &Store) -> Connection {
    let place = store.describe();
    let (exit, state, line, runner, next) = match pairing::status(store.tokens()).await {
        RunnerStatus::Connected { name, account_name } => (
            Exit::Ok,
            "connected",
            format!("connected: Runner \"{name}\" in {account_name}\nToken store: {place}"),
            Some((name, account_name)),
            None,
        ),
        RunnerStatus::Unpaired => (
            Exit::Unpaired,
            "unpaired",
            format!("unpaired: no token in {place}. Pair with `elise pair <code>`."),
            None,
            Some("elise login"),
        ),
        RunnerStatus::Revoked if store.is_read_only() => (
            Exit::Revoked,
            "revoked",
            format!("revoked: Elise rejected the token in {TOKEN_VARIABLE}. Pair again to get a new one."),
            None,
            Some("elise login"),
        ),
        RunnerStatus::Revoked => (
            Exit::Revoked,
            "revoked",
            format!("revoked: Elise rejected the token, so it was removed from {place}. Pair again with a new code."),
            None,
            Some("elise login"),
        ),
        RunnerStatus::Offline => {
            (Exit::Offline, "offline", format!("offline: Elise could not be reached.\nToken store: {place}"), None, Some("elise status"))
        }
    };
    Connection { exit, state, line, runner, next }
}

async fn tool_output(program: &std::path::Path, args: &[&str]) -> Option<std::process::Output> {
    let mut command = tokio::process::Command::new(program);
    command.args(args).stdin(std::process::Stdio::null()).kill_on_drop(true);
    tokio::time::timeout(std::time::Duration::from_secs(30), command.output()).await.ok()?.ok()
}

async fn git_installed() -> Result<String, String> {
    let output = tool_output(std::path::Path::new("git"), &["--version"]).await.filter(|output| output.status.success());
    match output {
        Some(output) => Ok(Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "installed".to_string())),
        None => {
            Err("git was not found on this computer. Install it from https://git-scm.com/downloads, then run doctor again.".to_string())
        }
    }
}

async fn claude_ready() -> Result<String, String> {
    let Some(claude) = crate::tools::find_claude() else {
        return Err("`claude` (Claude Code) was not found on this computer. Install Claude Code, then run `claude auth login` as the user the Runner runs as.".to_string());
    };
    let shown = format!("signed in ({})", claude.display());
    let tools = scan::Tools { claude: Some(claude), node: None, skills: Default::default() };
    scan::claude_code_ready(&tools, &Stop::never()).await.map(|()| shown)
}

async fn runner_paired(store: &Store) -> Result<String, String> {
    match pairing::status(store.tokens()).await {
        RunnerStatus::Connected { name, account_name } => Ok(format!("Runner \"{name}\" in {account_name}")),
        RunnerStatus::Unpaired => {
            Err("this computer is not paired. Run `elise login`, or `elise pair <code>` with a code from Elise.".to_string())
        }
        RunnerStatus::Revoked => Err("Elise rejected this Runner's token. Run `elise login` or `elise pair <code>` again.".to_string()),
        RunnerStatus::Offline => Err("Elise could not be reached. Check the connection, then run doctor again.".to_string()),
    }
}

struct Checks {
    json: bool,
    all_passed: bool,
    list: Vec<serde_json::Value>,
}

impl Checks {
    fn line(&mut self, status: &str, name: &str, detail: &str) {
        let label = match status {
            "pass" => "pass",
            "fail" => "FAIL",
            _ => "skip",
        };
        json::say(self.json, &format!("{label}  {name}: {detail}"));
        self.list.push(serde_json::json!({ "name": name, "status": status, "detail": detail }));
    }

    fn report(&mut self, name: &str, result: Result<String, String>) {
        match result {
            Ok(detail) => self.line("pass", name, &detail),
            Err(fix) => {
                self.all_passed = false;
                self.line("fail", name, &fix);
            }
        }
    }
}

pub async fn doctor(store: &Store, named: &[String], json: bool) -> Exit {
    let mut checks = Checks { json, all_passed: true, list: Vec::new() };
    let git = git_installed().await;
    let git_found = git.is_ok();
    checks.report("git", git);
    #[cfg(windows)]
    {
        use elise_runner_core::find;
        checks.report("git for windows", find::git_for_windows_verdict(git_found, &find::WinEnv::from_process(), &|p| p.is_file()));
    }
    let settings = Settings::load(&settings_file());
    checks.report("claude", claude_ready().await);
    #[cfg(windows)]
    checks.report(
        "node",
        elise_runner_core::find::find_on_windows("node").map(|node| node.display().to_string()).ok_or_else(|| {
            "`node` (Node.js) was not found on this computer. Install it from https://nodejs.org, then run doctor again.".to_string()
        }),
    );
    checks.report("paired", runner_paired(store).await);

    if let Some(problem) = &settings.problem {
        checks.report("settings", Err(format!("the Runner's settings file was not used: {problem}.")));
    }
    let defaults = ["github.com".to_string(), "gitlab.com".to_string()];
    let mut hosts: Vec<&String> = Vec::new();
    for host in named.iter().chain(&settings.gitlab_hosts) {
        if !hosts.contains(&host) {
            hosts.push(host);
        }
    }
    if hosts.is_empty() {
        hosts.extend(defaults.iter());
    }
    for host in hosts {
        if !git_found {
            checks.line("skip", host, "needs git");
            continue;
        }
        let result = match elise_runner_core::providers::probe_address(host, &settings) {
            Ok(address) => git_access::check_host(&address).await.map(|()| "git can read from this host".to_string()),
            Err(refusal) => Err(refusal),
        };
        checks.report(host, result);
    }
    let (status, detail) = match skill::installed() {
        skill::Installed::Current(dir) => ("pass", format!("up to date, in {}", dir.display())),
        skill::Installed::OutOfDate(dir) => ("skip", format!("out of date, in {}. Run `elise skill install` to update it.", dir.display())),
        skill::Installed::No => ("skip", "not installed. For a coding agent such as Claude Code, run `elise skill install`.".to_string()),
    };
    checks.line(status, "agent skill", &detail);
    let exit = if checks.all_passed { Exit::Ok } else { Exit::Error };
    if json {
        let failure = (!checks.all_passed).then_some(json::Failure {
            code: "check_failed",
            message: "A check failed. The fix is in its detail.",
            next: "elise doctor",
            retry: None,
        });
        return json::emit(exit, serde_json::json!({ "checks": checks.list }), failure);
    }
    exit
}

pub async fn unpair(store: &Store, json: bool) -> Exit {
    let access_stored = !store.access.is_read_only() && store.access.tokens().token().is_some();
    if store.is_read_only() && !access_stored {
        let message = format!(
            "The token comes from {TOKEN_VARIABLE}, which elise does not manage. \
             Remove the Runner in Elise, then unset the variable."
        );
        return fail(json, Exit::Error, "read_only_token", &message, "unset ELISE_RUNNER_TOKEN");
    }
    let was_paired = !store.is_read_only() && store.tokens().token().is_some();
    if was_paired {
        match pairing::unpair(store.tokens()).await {
            Ok(_) => json::say(json, &format!("Unpaired: Elise dropped the token and it was removed from {}.", store.describe())),
            Err(_) => {
                let message =
                    format!("Could not reach Elise. The token is kept in {}, so you can run `elise unpair` again.", store.describe());
                return fail(json, Exit::Offline, "offline", &message, "elise unpair");
            }
        }
    } else if !access_stored {
        json::say(json, "This computer is not paired.");
    }
    if let Some(held) = store.cli_access().filter(|_| access_stored) {
        if !cli_access::revoke(&held).await {
            let message = format!(
                "Could not revoke the CLI access in Elise. It is kept in {}, so you can run `elise unpair` again, or revoke it in the Runners list in Elise.",
                store.access.describe()
            );
            return fail(json, Exit::Offline, "offline", &message, "elise unpair");
        }
        store.access.tokens().forget();
        json::say(json, &format!("CLI access: Elise revoked it and it was removed from {}.", store.access.describe()));
    }
    if json {
        return json::emit(Exit::Ok, serde_json::json!({ "wasPaired": was_paired, "cliAccessRemoved": access_stored }), None);
    }
    Exit::Ok
}

type Running<'a> = Vec<Pin<Box<dyn Future<Output = JobEnd> + 'a>>>;

async fn one_ended(running: &mut Running<'_>) -> JobEnd {
    poll_fn(|cx| {
        for index in 0..running.len() {
            if let Poll::Ready(end) = running[index].as_mut().poll(cx) {
                drop(running.swap_remove(index));
                return Poll::Ready(end);
            }
        }
        Poll::Pending
    })
    .await
}

#[derive(Default)]
struct Ends {
    removed: bool,
    stopped_from_elise: bool,
}

impl Ends {
    fn note(&mut self, store: &Store, end: JobEnd) {
        match end {
            JobEnd::Removed if !self.removed => {
                self.removed = true;
                store.tokens().forget();
                eprintln!("Elise rejected the token during the Scan: the Runner was removed, so the Scan was stopped and the token was forgotten. Pair again with a new code.");
            }
            JobEnd::StoppedFromElise => self.stopped_from_elise = true,
            JobEnd::Removed | JobEnd::Ended => {}
        }
    }

    async fn drain(&mut self, store: &Store, running: &mut Running<'_>) {
        while !running.is_empty() {
            let end = one_ended(running).await;
            self.note(store, end);
        }
    }
}

fn revoked_body(json: bool, message: &str) -> Exit {
    fail_quietly(json, Exit::Revoked, "revoked", message, "elise pair <code>")
}

fn forget_removed_runner(store: &Store) -> String {
    store.tokens().forget();
    let message = if store.is_read_only() {
        format!("Elise rejected the token in {TOKEN_VARIABLE}: the Runner was removed. Pair again to get a new one.")
    } else {
        "Elise rejected the token: the Runner was removed in Elise, so the token was forgotten. Pair again with a new code.".to_string()
    };
    eprintln!("{message}");
    message
}

const CLAIM_OWN_SCAN_EVERY: Duration = Duration::from_secs(2);
const CLAIM_OWN_SCAN_TRIES: u32 = 30;

fn claim_own_scan_every() -> Duration {
    #[cfg(debug_assertions)]
    if let Some(millis) = std::env::var("ELISE_SCAN_CLAIM_MS").ok().and_then(|text| text.parse().ok()) {
        return Duration::from_millis(millis);
    }
    CLAIM_OWN_SCAN_EVERY
}

pub(crate) async fn run_scan(store: &Store, scan_id: &str, json: bool) -> Option<Exit> {
    let Some(token) = store.tokens().token() else {
        let message = "This computer is not paired. Pair it with `elise pair <code>`.";
        return Some(fail(json, Exit::Unpaired, "unpaired", message, "elise pair <code>"));
    };
    let every = claim_own_scan_every();
    let give_up_at = Instant::now() + every * CLAIM_OWN_SCAN_TRIES;
    let claimed = loop {
        match scan::claim_scan(&token, scan_id).await {
            Claimed::Nothing { .. } if Instant::now() < give_up_at => sleep(every).await,
            claimed => break claimed,
        }
    };
    match claimed {
        Claimed::Job(job) => Some(work(store, true, 1, json, Some(job)).await),
        Claimed::Nothing { .. } => None,
        Claimed::Removed => Some(revoked_body(json, &forget_removed_runner(store))),
        Claimed::Offline => {
            let message = "Could not reach Elise. Check the connection and try again.";
            Some(fail(json, Exit::Offline, "offline", message, &format!("elise scan show {scan_id}")))
        }
    }
}

pub async fn run(store: &Store, once: bool, parallel: usize, json: bool, verbose: bool) -> Exit {
    elise_runner_core::telemetry::set_verbose(verbose);
    work(store, once, parallel, json, None).await
}

async fn work(store: &Store, once: bool, parallel: usize, json: bool, mut claimed_already: Option<Box<Job>>) -> Exit {
    let Some(stop) = stop_on_signal("Stopping.") else {
        let message = "Could not listen for Ctrl-C and stop signals, so a Scan could not be stopped cleanly.";
        return fail(json, Exit::Error, "signals_unavailable", message, "elise run");
    };
    let skill = Skill::new();
    let find_tools = || skill.tools();
    let log = ScanLog { json, ..ScanLog::default() };
    let on_event = |scan_id: &str, event: Event| log.tell(scan_id, event);
    let (find_tools, on_event, stop) = (&find_tools, &on_event, &stop);
    let mut running: Running<'_> = Vec::new();
    let mut claimed_any = false;
    let mut offline = false;
    let mut wait = scan::POLL_EVERY;
    if !once {
        json::say(json, "Waiting for Scans from Elise. Stop with Ctrl-C.");
    }
    if parallel > 1 {
        json::say(
            json,
            &format!(
                "Running up to {parallel} Scans at once. Elise allows 3 live Runner Scans for an Account, shared with its other Runners."
            ),
        );
    }
    let stopped_idle = || {
        eprintln!("Stopped. No Scan was running.");
        Exit::Ok
    };
    let mut ends = Ends::default();
    let finished = |ends: &Ends| {
        if ends.removed {
            Exit::Revoked
        } else if once && ends.stopped_from_elise {
            Exit::StoppedFromElise
        } else if log.all_succeeded() {
            Exit::Ok
        } else {
            Exit::Error
        }
    };
    loop {
        if ends.removed {
            ends.drain(store, &mut running).await;
            return revoked_body(json, "Elise rejected the token during the Scan: the Runner was removed. Pair again with a new code.");
        }
        if stop.is_stopped() {
            ends.drain(store, &mut running).await;
            return if log.any_ended() || ends.removed || (once && ends.stopped_from_elise) { finished(&ends) } else { stopped_idle() };
        }
        let claiming = !(once && claimed_any);
        if claiming && running.len() < parallel {
            let Some(token) = store.tokens().token() else {
                if store.cli_access().is_some() {
                    let message = "This computer holds CLI access but no Runner token, and `run` needs the Runner token. Run `elise login` and choose to run Scans on this computer.";
                    return fail(json, Exit::Unpaired, "unpaired", message, "elise login");
                }
                let message = "This computer is not paired. Pair it with `elise pair <code>`.";
                return fail(json, Exit::Unpaired, "unpaired", message, "elise pair <code>");
            };
            while running.len() < parallel {
                let claimed = match claimed_already.take() {
                    Some(job) => Claimed::Job(job),
                    None => scan::claim(&token).await,
                };
                let claimed = match claimed {
                    Claimed::Nothing { .. } => match scan::claim_cross_check(&token).await {
                        scan::CrossClaimed::Job(job) => {
                            offline = false;
                            claimed_any = true;
                            let token = token.clone();
                            running.push(Box::pin(async move { scan::run_cross_check(&token, *job, find_tools, on_event, stop).await }));
                            if once && running.len() >= parallel {
                                break;
                            }
                            continue;
                        }
                        scan::CrossClaimed::Removed => Claimed::Removed,
                        scan::CrossClaimed::Nothing => claimed,
                    },
                    other => other,
                };
                match claimed {
                    Claimed::Job(job) => {
                        offline = false;
                        claimed_any = true;
                        let token = token.clone();
                        running.push(Box::pin(async move {
                            scan::run_job(&token, *job, find_tools, &Settings::load(&settings_file()), on_event, stop).await
                        }));
                    }
                    Claimed::Removed => {
                        let message = forget_removed_runner(store);
                        ends.drain(store, &mut running).await;
                        return revoked_body(json, &message);
                    }
                    _ if stop.is_stopped() => break,
                    Claimed::Nothing { .. } if once && !claimed_any => {
                        let message = "Nothing to claim.";
                        json::say(json, message);
                        return fail_quietly(json, Exit::NothingToClaim, "nothing_to_claim", message, "elise run --once");
                    }
                    Claimed::Offline if once && !claimed_any => {
                        let message = "Could not reach Elise. Check the connection and try again.";
                        return fail(json, Exit::Offline, "offline", message, "elise run --once");
                    }
                    Claimed::Nothing { wait: asked } => {
                        offline = false;
                        wait = asked;
                        break;
                    }
                    Claimed::Offline => {
                        if !offline {
                            eprintln!("Could not reach Elise. Trying again every few seconds.");
                        }
                        offline = true;
                        wait = scan::POLL_EVERY;
                        break;
                    }
                }
                if once && claimed_any && running.len() >= parallel {
                    break;
                }
            }
        }
        if once && claimed_any && running.is_empty() {
            if ends.removed {
                return revoked_body(json, "Elise rejected the token during the Scan: the Runner was removed. Pair again with a new code.");
            }
            return finished(&ends);
        }
        let may_claim = !(once && claimed_any) && running.len() < parallel;
        if running.is_empty() {
            tokio::select! {
                _ = sleep(wait) => {}
                _ = stop.stopped() => {}
            }
        } else {
            tokio::select! {
                end = one_ended(&mut running) => ends.note(store, end),
                _ = sleep(wait), if may_claim => {}
                _ = stop.stopped() => {}
            }
        }
    }
}

#[cfg(unix)]
fn stop_signals() -> Option<(tokio::signal::unix::Signal, tokio::signal::unix::Signal)> {
    use tokio::signal::unix::{signal, SignalKind};
    Some((signal(SignalKind::interrupt()).ok()?, signal(SignalKind::terminate()).ok()?))
}

#[cfg(windows)]
fn stop_signals() -> Option<(tokio::signal::windows::CtrlC, tokio::signal::windows::CtrlBreak)> {
    Some((tokio::signal::windows::ctrl_c().ok()?, tokio::signal::windows::ctrl_break().ok()?))
}

fn stop_on_signal(message: &'static str) -> Option<Stop> {
    let (mut interrupt, mut terminate) = stop_signals()?;
    let (stopper, stop) = Stopper::new();
    tokio::spawn(async move {
        tokio::select! {
            _ = interrupt.recv() => {}
            _ = terminate.recv() => {}
        }
        eprintln!("{message}");
        stopper.stop();
    });
    Some(stop)
}

#[derive(Default)]
struct ScanLog {
    json: bool,
    state: Mutex<LogState>,
}

#[derive(Default)]
struct LogState {
    repos: HashMap<String, String>,
    sent: HashMap<String, bool>,
    ended: usize,
    failed: usize,
}

impl ScanLog {
    fn tell(&self, scan_id: &str, event: Event) {
        let mut state = self.state.lock().expect("the log is not poisoned");
        if let Event::Claimed { repo, .. } = &event {
            state.repos.insert(scan_id.to_string(), repo.clone());
        }
        let repo = state.repos.get(scan_id).cloned().unwrap_or_default();
        let mut line_event: Option<serde_json::Value> = None;
        let mut say = |name: &str, fields: serde_json::Value| line_event = Some(json::event(name, scan_id, fields));
        let line = match event {
            Event::Claimed { repo, model, cap_usd, .. } => {
                say("claimed", serde_json::json!({ "repo": repo, "model": model, "capUsd": cap_usd }));
                format!("Scan claimed: model {model}, spend limit {}", dollars(cap_usd))
            }
            Event::PhaseStarted { phase } => {
                say("phase_started", serde_json::json!({ "phase": phase }));
                format!("{} started", scan::run_label(&phase))
            }
            Event::PhaseEnded { phase, cost_usd, pool_left_usd } => {
                say("phase_finished", serde_json::json!({ "phase": phase, "costUsd": cost_usd, "poolLeftUsd": pool_left_usd }));
                let spent = cost_usd.map(dollars).unwrap_or_else(|| "an unknown amount".to_string());
                format!("{} ended: spent {spent}, {} left of the Pool", scan::run_label(&phase), dollars(pool_left_usd))
            }
            Event::Finding { fingerprint, verdict, severity } => {
                say("finding", serde_json::json!({ "fingerprint": fingerprint, "verdict": verdict, "severity": severity }));
                String::new()
            }
            Event::RepairStarted => "the repair run started: the check failed, the agent gets one run to fix it".to_string(),
            Event::ResultSent { sent } => {
                state.sent.insert(scan_id.to_string(), sent);
                if sent { "result sent to Elise" } else { "the result could not be sent to Elise" }.to_string()
            }
            Event::StoppedFromElise { kept, .. } => {
                say("stopped", serde_json::json!({ "workFolder": kept.as_ref().map(|path| path.display().to_string()) }));
                let kept = kept.map(|path| format!(" Work folder kept: {}", path.display())).unwrap_or_default();
                format!("Scan stopped from Elise.{kept}")
            }
            Event::Ended { ok, message, kept, job, .. } => {
                let sent = state.sent.remove(scan_id).unwrap_or(false);
                let mut fields = serde_json::json!({
                    "state": if ok { "succeeded" } else { "failed" },
                    "sent": sent,
                    "workFolder": kept.as_ref().map(|path| path.display().to_string()),
                });
                if let EndedJob::CrossCheck(Some(tally)) = &job {
                    fields["crossCheck"] = serde_json::json!(tally);
                }
                say("result", fields);
                state.ended += 1;
                if !ok {
                    state.failed += 1;
                }
                let kept = kept.map(|path| format!(" Work folder kept: {}", path.display())).unwrap_or_default();
                match (job, ok) {
                    (EndedJob::CrossCheck(_), true) => format!("Cross-check succeeded. {message}"),
                    (EndedJob::CrossCheck(_), false) => format!("Cross-check failed: {message}"),
                    (EndedJob::Scan, true) => format!("Scan succeeded.{kept}"),
                    (EndedJob::Scan, false) => format!("Scan failed: {message}{kept}"),
                }
            }
        };
        if self.json {
            if let Some(event) = line_event {
                println!("{event}");
            }
            if !line.is_empty() {
                eprintln!("[{repo} {scan_id}] {line}");
            }
        } else if !line.is_empty() {
            println!("[{repo} {scan_id}] {line}");
        }
    }

    fn any_ended(&self) -> bool {
        self.state.lock().expect("the log is not poisoned").ended > 0
    }

    fn all_succeeded(&self) -> bool {
        let state = self.state.lock().expect("the log is not poisoned");
        state.ended > 0 && state.failed == 0
    }
}

pub fn dollars(usd: f64) -> String {
    let text = format!("{usd:.4}");
    let text = text.trim_end_matches('0');
    match text.split_once('.') {
        Some((whole, cents)) if cents.len() < 2 => format!("${whole}.{cents:0<2}"),
        _ => format!("${text}"),
    }
}
