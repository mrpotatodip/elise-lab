use crate::access::{self, Resolved};
use crate::archives;
use crate::commands::{self, confirm, dollars, fail};
use crate::json;
use crate::local_work;
use crate::repos;
use crate::results::VERIFY_ONLY;
use crate::scan_args::ScanArgs;
use crate::store::Store;
use crate::Exit;
use elise_runner_core::cli_results;
use elise_runner_core::engine::dashboard_url;
use elise_runner_core::engine_client::{Denied, EngineClient, Scope};
use elise_runner_core::repo_name::{self, RepoName};
use elise_runner_core::scan;
use elise_runner_core::scan_start::{self, Choice, Progress, RunnerRow};
use elise_runner_core::start_hint;
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tokio::time::sleep;

const NO_SCAN: &str = "no-scan";
const DEFAULT_TIMEOUT_SECS: u64 = 3600;
const AFTER_RUN_SECS: u64 = 30;
const POLL_EVERY: Duration = Duration::from_secs(5);

fn poll_every() -> Duration {
    #[cfg(debug_assertions)]
    if let Some(millis) = std::env::var("ELISE_SCAN_POLL_MS").ok().and_then(|text| text.parse().ok()) {
        return Duration::from_millis(millis);
    }
    POLL_EVERY
}

pub(crate) fn usage(json: bool, code: &str, message: &str) -> Exit {
    fail(json, Exit::Usage, code, message, "elise help scan")
}

fn runner_refusal(json: bool, code: &str, headline: &str, runners: &[RunnerRow]) -> Exit {
    let mut message = headline.to_string();
    let listed: Vec<Value> = runners
        .iter()
        .map(|runner| {
            message.push_str(&format!("\n  {}  {}", runner.id, runner.name));
            json!({ "id": runner.id, "name": runner.name })
        })
        .collect();
    access::refuse_with(json, Exit::Usage, code, &message, "elise scan --runner <name>", listed)
}

fn end(json: bool, exit: Exit, scan: Value, code: &str, message: &str, next: &str) -> Exit {
    if exit == Exit::Ok {
        json::say(json, message);
        if json {
            return json::emit(Exit::Ok, json!({ "scan": scan }), None);
        }
        return Exit::Ok;
    }
    eprintln!("{message}");
    if json {
        return json::emit(exit, json!({ "scan": scan }), Some(json::Failure { code, message, next, retry: None }));
    }
    exit
}

enum Followed {
    Over(Progress),
    Open(String),
}

async fn follow(client: &EngineClient<'_>, scan_id: &str, seconds: u64, json: bool) -> Result<Followed, Exit> {
    let deadline = Instant::now() + Duration::from_secs(seconds);
    let mut last = "queued".to_string();
    let mut told_offline = false;
    loop {
        match scan_start::progress(client, scan_id).await {
            Ok(progress) => {
                told_offline = false;
                if progress.status != last {
                    json::say(json, &format!("Scan {scan_id}: {}", progress.status));
                    last = progress.status.clone();
                }
                if progress.is_over() {
                    return Ok(Followed::Over(progress));
                }
            }
            Err(Denied::Offline) => {
                if !told_offline {
                    eprintln!("Could not reach Elise. Trying again.");
                    told_offline = true;
                }
            }
            Err(why) => return Err(access::denied(json, why)),
        }
        if Instant::now() >= deadline {
            return Ok(Followed::Open(last));
        }
        sleep(poll_every()).await;
    }
}

async fn report_job_sources_without_taking_a_job(store: &Store) {
    if let Some(token) = store.tokens().token() {
        scan::claim_scan(&token, NO_SCAN).await;
    }
}

pub(crate) async fn choose_runner(store: &Store, client: &EngineClient<'_>, args: &ScanArgs) -> Result<RunnerRow, Exit> {
    let runner = pick_runner(store, client, args).await?;
    if scan_start::this_runner(store.tokens()).await.is_some_and(|here| here.id == runner.id) {
        report_job_sources_without_taking_a_job(store).await;
    }
    Ok(runner)
}

async fn pick_runner(store: &Store, client: &EngineClient<'_>, args: &ScanArgs) -> Result<RunnerRow, Exit> {
    let json = args.json;
    let here = scan_start::this_runner(store.tokens()).await;
    if args.run {
        let Some(here) = here else {
            let message = "`--run` runs the Scan on this computer, and this computer has no working Runner. Run `elise login` and choose to run Scans here, or leave out `--run`.";
            return Err(fail(json, Exit::Unpaired, "unpaired", message, "elise login"));
        };
        let other =
            args.runner.as_deref().filter(|wanted| !here.id.eq_ignore_ascii_case(wanted) && !here.name.eq_ignore_ascii_case(wanted));
        if other.is_some() {
            return Err(usage(
                json,
                "run_needs_this_runner",
                "`--run` runs the Scan on this computer, so it uses this computer's Runner, not another.",
            ));
        }
        return Ok(here);
    }
    let listed = scan_start::list_runners(client).await.map_err(|why| access::denied(json, why))?;
    match scan_start::choose(args.runner.as_deref(), here.as_ref(), &listed) {
        Choice::One(runner) => Ok(runner),
        Choice::Unknown(wanted) => {
            let connected: Vec<RunnerRow> = listed.into_iter().filter(|runner| runner.state == "connected").collect();
            Err(runner_refusal(
                json,
                "unknown_runner",
                &format!("No connected Runner is called `{wanted}`. Connected Runners:"),
                &connected,
            ))
        }
        Choice::Many(runners) => {
            let headline = match args.runner {
                Some(_) => "That name fits more than one Runner. Name one by its ID:",
                None => "More than one Runner could take this Scan. Choose one with `--runner`:",
            };
            Err(runner_refusal(json, "runner_needed", headline, &runners))
        }
        Choice::None => {
            let message =
                "This Account has no connected Runner. Run `elise login` and choose to run Scans on this computer, or add one in Elise.";
            Err(fail(json, Exit::Usage, "no_runner", message, "elise login"))
        }
    }
}

pub async fn runners(store: &Store, json: bool) -> Exit {
    let client = match access::client(store, Scope::Read, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let listed = match scan_start::list_runners(&client).await {
        Ok(listed) => listed,
        Err(why) => return access::denied(json, why),
    };
    let here = scan_start::this_runner(store.tokens()).await;
    let is_here = |runner: &RunnerRow| here.as_ref().is_some_and(|here| here.id == runner.id);
    if json {
        let shown: Vec<Value> = listed
            .iter()
            .map(|runner| json!({ "id": runner.id, "name": runner.name, "state": runner.state, "thisComputer": is_here(runner) }))
            .collect();
        return json::emit(Exit::Ok, json!({ "runners": shown }), None);
    }
    if listed.is_empty() {
        println!("No Runners in this Account yet.");
        return Exit::Ok;
    }
    let mut rows = vec![["NAME", "STATE", "WHERE", "ID"].map(String::from).to_vec()];
    rows.extend(listed.iter().map(|runner| {
        let place = if is_here(runner) { "this computer" } else { "" };
        vec![runner.name.clone(), runner.state.clone(), place.to_string(), runner.id.clone()]
    }));
    repos::print_table(&rows);
    Exit::Ok
}

pub(crate) struct Choices {
    pub(crate) budget: Option<f64>,
    pub(crate) settings: scan_start::Settings,
}

async fn model_shown(store: &Store, args: &ScanArgs, asked: Option<&str>, runner: &RunnerRow) -> String {
    if let Some(asked) = asked {
        return asked.to_string();
    }
    let here = args.run || scan_start::this_runner(store.tokens()).await.is_some_and(|here| here.id == runner.id);
    if !here {
        return "the one in that computer's Claude Code settings, else Claude Code's default".to_string();
    }
    match scan::own_model() {
        Some(model) => format!("{model} (from your Claude Code settings)"),
        None => "Claude Code's default".to_string(),
    }
}

impl Choices {
    pub(crate) async fn say(&self, store: &Store, args: &ScanArgs, runner: &RunnerRow) {
        let json = args.json;
        let folders = match self.settings.folders.as_slice() {
            [] => "all".to_string(),
            chosen => format!("{} (a Partial Scan)", chosen.join(", ")),
        };
        let cap = self.budget.map(dollars).unwrap_or_else(|| format!("{} (the default)", dollars(scan_start::DEFAULT_CAP_USD)));
        json::say(json, &format!("Model:   {}", model_shown(store, args, self.settings.model.as_deref(), runner).await));
        json::say(json, &format!("Cap:     {cap}"));
        json::say(json, &format!("Folders: {folders}"));
        json::say(json, &format!("Runner:  {}", runner.name));
    }

    pub(crate) fn add_to(&self, shown: &mut Value) {
        if let Some(model) = &self.settings.model {
            shown["model"] = json!(model);
        }
        if let Some(effort) = self.settings.effort {
            shown["effort"] = json!(effort);
        }
        if !self.settings.folders.is_empty() {
            shown["folders"] = json!(self.settings.folders);
        }
    }
}

pub async fn scan(store: &Store, args: &ScanArgs, interactive: bool) -> Exit {
    let json = args.json;
    if args.profile.as_deref().is_some_and(|text| !scan_start::names_the_only_profile(text)) {
        return usage(json, "bad_profile", "Every Scan does the standard work, so there is no profile to choose: leave out `--profile`.");
    }
    if args.effort.as_deref().is_some_and(|text| !scan_start::names_the_only_effort(text)) {
        return usage(json, "bad_effort", "Every Scan runs at high effort: leave out `--effort`.");
    }
    let budget = match args.budget.as_deref() {
        None => None,
        Some(text) => match text.parse::<f64>().ok().filter(|budget| budget.is_finite() && *budget > 0.0) {
            Some(budget) => Some(budget),
            None => return usage(json, "bad_budget", "`--budget` takes a number of dollars above 0"),
        },
    };
    let model = match args.model.as_deref() {
        None => None,
        Some(text) => match scan_start::model_of(text) {
            Some(model) => Some(model),
            None => return usage(json, "bad_model", "`--model` takes a model name or ID, such as opus or claude-sonnet-5-5"),
        },
    };
    let effort = args.effort.is_some().then_some(scan_start::EFFORT);
    let choices =
        Choices { budget, settings: scan_start::Settings { model, effort, folders: args.folders.clone(), check_again: args.check_again } };
    let timeout = match args.timeout.as_deref() {
        None => DEFAULT_TIMEOUT_SECS,
        Some(text) => match scan_start::parse_timeout(text) {
            Some(seconds) => seconds,
            None => return usage(json, "bad_timeout", "`--timeout` takes a time such as 90, 30m or 2h"),
        },
    };
    if args.timeout.is_some() && !args.wait && !args.run {
        return usage(json, "timeout_needs_wait", "`--timeout` goes with `--wait`");
    }
    if let Some(text) = args.fail_on.as_deref() {
        if cli_results::SEVERITIES.iter().all(|known| !text.eq_ignore_ascii_case(known)) {
            return usage(json, "bad_fail_on", &format!("`--fail-on` takes one of: {}", cli_results::SEVERITIES.join(", ")));
        }
        if !args.wait && !args.run {
            return usage(json, "fail_on_needs_wait", "`--fail-on` goes with `--wait`");
        }
    }
    if args.fix_check.is_some() && !args.folders.is_empty() {
        let message =
            "A fix check reads the files of the problems it checks, so it takes no folder: leave out `--folder` or `--fix-check`.";
        return usage(json, "fix_check_takes_no_folder", message);
    }
    if args.fix_check.is_none() && !args.findings.is_empty() {
        let message = "`--finding` names a problem for a fix check to verify: add `--fix-check`, or leave out `--finding`.";
        return usage(json, "finding_needs_fix_check", message);
    }
    if let Some(exit) = archives::zip_flags_problem(args) {
        return exit;
    }
    let text = args.repo.as_deref().unwrap_or(".");
    let named = repo_name::parse(text);
    if args.require_pushed && (args.zip.is_some() || named.as_ref().is_ok_and(|name| *name != RepoName::Current)) {
        let message = "`--require-pushed` checks this checkout, so use it with `.` or no repo, and without `--zip`.";
        return usage(json, "require_pushed_needs_checkout", message);
    }
    if !args.yes && !interactive {
        let message = "`scan` asks before it starts a Scan, and no question can be asked here. Add `--yes` to start it.";
        return fail(json, Exit::Usage, "needs_yes", message, "elise scan --yes");
    }
    let client = match access::client(store, Scope::Start, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let fix_check = match args.fix_check.as_deref() {
        None => None,
        Some(text) => match access::scan(&client, text, None, json).await {
            Ok(first) => Some(first.scan_id),
            Err(exit) => return exit,
        },
    };
    if args.zip.is_some() {
        return archives::scan_zip(store, &client, args, &choices, timeout, fix_check.as_deref()).await;
    }
    let (known, added, local_branch) = match access::resolve_repo(&client, text, json).await {
        Ok(Resolved::Known(target)) => (Some(target.repo), None, target.branch),
        Ok(Resolved::New { name, branch }) => match scan_start::new_repo(&name) {
            Some(added) => (None, Some(added), branch),
            None => return usage(json, "bad_repo_name", &format!("`{text}` is not a repo elise can add")),
        },
        Err(exit) => return exit,
    };
    let (provider, url, shown_repo) = match (&known, &added) {
        (Some(repo), _) => (repo.provider().to_string(), repo.url.clone(), repo.name()),
        (None, Some(added)) => (added.provider.to_string(), added.url.clone(), added.url.trim_start_matches("https://").to_string()),
        (None, None) => return usage(json, "bad_repo_name", &format!("`{text}` is not a repo elise can add")),
    };
    if provider == "upload" {
        return usage(json, "upload_repo", &format!("`{shown_repo}` is an uploaded app. Scan it with `elise scan --zip FILE --app NAME`."));
    }
    let branch = args.branch.clone().or(local_branch);
    if named == Ok(RepoName::Current) {
        if let Err(exit) = local_work::check(branch.as_deref(), args.require_pushed, json) {
            return exit;
        }
    }
    let runner = match choose_runner(store, &client, args).await {
        Ok(runner) => runner,
        Err(exit) => return exit,
    };
    let shown_branch = branch.clone().or_else(|| known.as_ref().and_then(|repo| repo.default_branch.clone()));
    let new_note = if added.is_some() { " (new: it will be added)" } else { "" };
    json::say(json, &format!("Repo:    {shown_repo}{new_note}"));
    json::say(json, &format!("Branch:  {}", shown_branch.as_deref().unwrap_or("the default branch")));
    choices.say(store, args, &runner).await;
    if let Some(first) = &fix_check {
        let which = match args.findings.len() {
            0 => "the open problems".to_string(),
            count => format!("the {count} named open problems"),
        };
        json::say(json, &format!("Check:   verify {which} of Scan {first}"));
    }
    if !args.yes && !confirm("Start this Scan?") {
        return fail(json, Exit::Error, "declined", "Nothing was started.", "elise scan");
    }
    if let Some(added) = &added {
        if let Err(why) = scan_start::add_repo(&client, added).await {
            return access::denied(json, why);
        }
    }
    let request = scan_start::Request {
        provider: &provider,
        url: &url,
        branch: branch.as_deref(),
        profile: scan_start::PROFILE,
        budget,
        runner_id: &runner.id,
        archive_id: None,
        fix_check_of: fix_check.as_deref(),
        fix_check_findings: &args.findings,
        settings: &choices.settings,
        start_hint: &start_hint::here(env!("CARGO_PKG_VERSION"), json),
    };
    let queued = match scan_start::start(&client, &request).await {
        Ok(queued) => queued,
        Err(why) => return access::denied(json, why),
    };
    let mut shown = json!({
        "id": queued.scan_id,
        "repo": shown_repo,
        "branch": shown_branch,
        "profile": queued.profile.as_deref().unwrap_or(scan_start::PROFILE),
        "capUsd": queued.max_budget_usd.or(budget),
        "runner": { "id": runner.id, "name": runner.name },
    });
    choices.add_to(&mut shown);
    if let Some(first) = fix_check {
        shown["fixCheckOf"] = json!(first);
    }
    started(store, &client, args, &queued, shown, timeout).await
}

async fn findings_at_or_above(client: &EngineClient<'_>, scan_id: &str, wanted: &str) -> Result<u64, Denied> {
    let limit = cli_results::severity_rank(Some(wanted));
    let detail = cli_results::scan_detail(client, scan_id).await?;
    let findings = cli_results::findings_of_scan(client, &detail).await?;
    Ok(findings
        .iter()
        .filter(|finding| finding.status != "rejected" && cli_results::severity_rank(finding.severity.as_deref()) <= limit)
        .count() as u64)
}

async fn unverified_at_or_above(client: &EngineClient<'_>, scan_id: &str, wanted: &str) -> Result<u64, Denied> {
    let limit = cli_results::severity_rank(Some(wanted));
    let diff = cli_results::scan_diff(client, scan_id).await?;
    let answers = diff["fixCheck"]["answers"].as_array().ok_or(Denied::Unreadable)?;
    Ok(answers
        .iter()
        .filter(|problem| problem["answer"] != "fix_seen" && cli_results::severity_rank(problem["severity"].as_str()) <= limit)
        .count() as u64)
}

pub(crate) async fn started(
    store: &Store,
    client: &EngineClient<'_>,
    args: &ScanArgs,
    queued: &scan_start::Queued,
    mut shown: Value,
    timeout: u64,
) -> Exit {
    let json = args.json;
    let link = format!("{}/scans/{}", dashboard_url(), queued.scan_id);
    shown["status"] = json!("queued");
    shown["link"] = json!(link);
    json::say(json, &format!("Scan queued: {}", queued.scan_id));
    json::say(json, &format!("Link: {link}"));
    if !args.wait && !args.run {
        if json {
            return json::emit(Exit::Ok, json!({ "scan": shown }), None);
        }
        return Exit::Ok;
    }
    let next = format!("elise scan show {}", queued.scan_id);
    let ran_here = if args.run { commands::run_scan(store, &queued.scan_id, json).await } else { None };
    if let Some(exit) = ran_here.filter(|exit| !matches!(exit, Exit::Ok | Exit::Error | Exit::StoppedFromElise)) {
        return exit;
    }
    if args.run && ran_here.is_none() {
        json::say(json, "Another process took this Scan, or it already ended. Following it.");
    }
    let wait_for = if ran_here.is_some() { AFTER_RUN_SECS } else { timeout };
    let done = match follow(client, &queued.scan_id, wait_for, json).await {
        Ok(Followed::Over(done)) => done,
        Ok(Followed::Open(status)) if ran_here.is_some() => {
            shown["status"] = json!(status);
            let message = format!("The Runner stopped before the Scan finished. See it at {link}");
            return end(json, Exit::Error, shown, "scan_unfinished", &message, &next);
        }
        Ok(Followed::Open(status)) => {
            shown["status"] = json!(status);
            let message = format!("The Scan is still running after {} seconds. It keeps running: {link}", timeout);
            return end(json, Exit::TimedOut, shown, "wait_timeout", &message, &next);
        }
        Err(exit) => return exit,
    };
    shown["status"] = json!(done.status);
    shown["costUsd"] = json!(done.usage.as_ref().map(|usage| usage.cost_usd));
    shown["summary"] = json!(done.summary);
    shown["error"] = json!(done.error);
    let partial = done.status == "succeeded"
        && match scan_start::is_partial(client, &queued.scan_id, done.partial).await {
            Ok(partial) => partial,
            Err(why) => return access::denied(json, why),
        };
    shown["partial"] = json!(partial);
    if done.verify_only {
        shown["verifyOnly"] = json!(true);
        if done.status == "succeeded" {
            json::say(json, &format!("{VERIFY_ONLY} See each answer: elise diff {}", queued.scan_id));
        }
    } else if args.fix_check.is_some() && done.status == "succeeded" {
        json::say(json, &format!("See each answer: elise diff {}", queued.scan_id));
    }
    let spent = done.usage.as_ref().map(|usage| format!(" Cost {}.", dollars(usage.cost_usd))).unwrap_or_default();
    match (done.status.as_str(), partial) {
        ("succeeded", false) => {
            let Some(wanted) = args.fail_on.as_deref().map(str::to_ascii_lowercase) else {
                return end(json, Exit::Ok, shown, "", &format!("Scan succeeded.{spent} {link}"), "");
            };
            let counted = if done.verify_only {
                unverified_at_or_above(client, &queued.scan_id, &wanted).await
            } else {
                findings_at_or_above(client, &queued.scan_id, &wanted).await
            };
            let matching = match counted {
                Ok(matching) => matching,
                Err(why) => return access::denied(json, why),
            };
            shown["failOn"] = json!({ "severity": wanted, "matching": matching });
            if matching == 0 {
                return end(json, Exit::Ok, shown, "", &format!("Scan succeeded.{spent} {link}"), "");
            }
            let (message, next) = if done.verify_only {
                let noun = if matching == 1 { "problem" } else { "problems" };
                let message =
                    format!("No fix is seen for {matching} {noun} at {wanted} or above: still there or can't tell.{spent} {link}");
                (message, format!("elise diff {}", queued.scan_id))
            } else {
                let noun = if matching == 1 { "finding" } else { "findings" };
                let message = format!("The Scan found {matching} {noun} at {wanted} or above.{spent} {link}");
                (message, format!("elise findings {}", queued.scan_id))
            };
            end(json, Exit::FindingsFound, shown, "findings_at_or_above", &message, &next)
        }
        ("succeeded", true) => {
            let why = match args.folders.as_slice() {
                [] => "money or time ran out before it covered everything.".to_string(),
                chosen => format!(
                    "it was told to read only {}. `elise report {} --full` says what else was left out.",
                    chosen.join(", "),
                    queued.scan_id
                ),
            };
            let message = format!("The Scan ended as a Partial Scan: {why}{spent} {link}");
            end(json, Exit::PartialScan, shown, "partial_scan", &message, &next)
        }
        ("failed", _) => {
            let why = done.error.as_deref().unwrap_or("it gave no reason");
            end(json, Exit::Error, shown, "scan_failed", &format!("The Scan failed: {why}.{spent} {link}"), &next)
        }
        _ => end(json, Exit::StoppedFromElise, shown, "scan_stopped", &format!("The Scan was stopped. {link}"), &next),
    }
}
