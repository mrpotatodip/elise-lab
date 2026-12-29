use super::agent_runs::agent_runs_by_phase;
use super::audit::execute;
use super::chosen_agent::{agent_of, opencode_is_chosen, running_on};
use super::control::{EndedJob, Event, OnEvent, OnScanEvent, Stop, Stopper, STOPPED};
use super::files::{read_agent_log, tail, Report};
use super::model;
use super::saved::{remove_expired_now_and_then, FolderLock, Places};
use super::spend::budget_for;
use super::tools::Tools;
use crate::engine::client;
use crate::engine::engine_url;
use crate::engine::Envelope;
use crate::live;
use crate::providers::label_of;
use crate::providers::Settings;
use crate::providers::JOB_SOURCES;
use crate::store::TokenStore;
use crate::trace;
use reqwest::StatusCode;
use serde::Deserialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::path::PathBuf;
use std::time::Duration;
use tokio::time::sleep;

pub const POLL_EVERY: Duration = Duration::from_secs(5);

const IDLE_WAIT_HEADER: &str = "x-elise-idle-wait-seconds";
const IDLE_WAIT_MAX: Duration = Duration::from_secs(300);

const REPORT_TRIES: u32 = 3;
const ERROR_MAX: usize = 3800;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub(super) scan_id: String,
    // The repository's address for a git job; an upload app's name for an archive job.
    pub(super) repo: String,
    // What the job reads. An older engine sends none: a git clone.
    #[serde(default)]
    pub(super) source: Source,
    #[serde(rename = "ref")]
    pub(super) git_ref: Option<String>,
    pub(super) skill: String,
    #[serde(default)]
    pub(super) model: String,
    // The cap the server gives the Scan. An older Worker sends none.
    #[serde(default)]
    pub(super) profile_cap_usd: Option<f64>,
    pub(super) max_budget_usd: f64,
    // The folders of the repository the Scan is limited to, empty for a Scan of everything. An older engine sends none.
    #[serde(default)]
    pub(super) scope_paths: Vec<String>,
    pub(super) prompt: String,
    // The four Phase prompts in order, when the engine builds them. An older engine sends none and
    // the Scan is one run on `prompt`.
    #[serde(default)]
    pub(super) phase_prompts: Vec<PhasePrompt>,
    #[serde(default)]
    pub(super) resume: bool,
    #[serde(default)]
    pub(super) resumes_scan_id: Option<String>,
    #[serde(default)]
    pub(super) earlier_scan_ids: Vec<String>,
    #[serde(default)]
    pub(super) handover_files: Vec<HandoverFile>,
    pub(super) priors_json: String,
    #[serde(default)]
    pub(super) verify_only: bool,
    #[serde(default)]
    pub(super) diff_base: Option<String>,
    #[serde(skip)]
    pub(super) new_flow: bool,
}

impl Job {
    pub(super) fn is_diff_scan(&self) -> bool {
        self.diff_base.is_some()
    }
}

pub(super) fn runs_new_flow() -> bool {
    !(cfg!(debug_assertions) && std::env::var_os("ELISE_OLD_FLOW").is_some())
}

#[derive(Deserialize)]
pub(super) struct HandoverFile {
    pub(super) name: String,
    pub(super) content: String,
}

pub(super) fn safe_handover_name(name: &str) -> bool {
    name.ends_with(".json")
        && name.len() <= 66
        && name.chars().next().is_some_and(|c| c.is_ascii_lowercase())
        && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '.')
        && name.matches('.').count() == 1
}

// git: clone `repo`. archive: download the zip of an upload Scan from Elise, which serves it only to
// the Runner that claimed the job, so the zip's id is not needed to ask for it.
#[derive(Deserialize, Default, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(super) enum Source {
    #[default]
    Git,
    Archive {},
}

#[derive(Deserialize)]
pub(super) struct PhasePrompt {
    pub(super) phase: String,
    pub(super) prompt: String,
}

pub enum Claimed {
    Job(Box<Job>),
    Nothing { wait: Duration },
    Offline,
    Removed,
}

fn idle_wait(sent: Option<&str>) -> Duration {
    let seconds = sent.and_then(|text| text.parse::<u64>().ok()).filter(|seconds| *seconds > 0);
    seconds.map_or(POLL_EVERY, |seconds| Duration::from_secs(seconds).min(IDLE_WAIT_MAX))
}

// The settings file is read again for every job, so a host added to it counts from the next Scan.
pub async fn work_loop(store: &dyn TokenStore, tools: FindTools<'_>, settings_file: &Path, on_event: OnScanEvent<'_>) {
    let never = Stop::never();
    loop {
        remove_expired_now_and_then();
        let mut wait = POLL_EVERY;
        if let Some(token) = store.token() {
            match claim(&token).await {
                Claimed::Job(job) => {
                    if run_job(&token, *job, tools, &Settings::load(settings_file), on_event, &never).await == JobEnd::Removed {
                        store.forget();
                    }
                    continue;
                }
                Claimed::Removed => store.forget(),
                Claimed::Nothing { wait: asked } => wait = asked,
                Claimed::Offline => {}
            }
        }
        sleep(wait).await;
    }
}

pub type FindTools<'a> = &'a (dyn Fn() -> Result<Tools, String> + Send + Sync);

pub async fn claim(token: &str) -> Claimed {
    ask_for_a_job(token, serde_json::json!({ "sources": JOB_SOURCES, "ownModel": true })).await
}

pub async fn claim_scan(token: &str, scan_id: &str) -> Claimed {
    ask_for_a_job(token, serde_json::json!({ "sources": JOB_SOURCES, "ownModel": true, "scanId": scan_id })).await
}

async fn ask_for_a_job(token: &str, wanted: serde_json::Value) -> Claimed {
    remove_expired_now_and_then();
    let answer = client().post(format!("{}/runners/claim", engine_url())).bearer_auth(token).json(&wanted).send().await;
    let Ok(response) = answer else {
        return Claimed::Offline;
    };
    let wait = idle_wait(response.headers().get(IDLE_WAIT_HEADER).and_then(|value| value.to_str().ok()));
    match response.status() {
        StatusCode::OK => match response.json::<Envelope<Option<Job>>>().await {
            Ok(Envelope { data: Some(job) }) => Claimed::Job(Box::new(job)),
            Ok(Envelope { data: None }) => Claimed::Nothing { wait },
            Err(_) => Claimed::Offline,
        },
        StatusCode::UNAUTHORIZED => Claimed::Removed,
        _ => Claimed::Offline,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JobEnd {
    Ended,
    StoppedFromElise,
    Removed,
}

#[derive(Clone, Copy)]
enum Unwanted {
    Cancelled,
    Removed,
}

fn check_every() -> Duration {
    #[cfg(debug_assertions)]
    if let Some(millis) = std::env::var("ELISE_JOB_CHECK_MS").ok().and_then(|text| text.parse().ok()) {
        return Duration::from_millis(millis);
    }
    POLL_EVERY
}

#[tracing::instrument(name = "engine_call", level = "debug", skip_all, fields(call = "job_state"))]
async fn check_job(token: &str, scan_id: &str) -> Option<Unwanted> {
    #[derive(Deserialize)]
    struct JobState {
        state: String,
    }
    let response = client().get(format!("{}/runners/jobs/{scan_id}", engine_url())).bearer_auth(token).send().await.ok()?;
    match response.status() {
        StatusCode::UNAUTHORIZED => Some(Unwanted::Removed),
        StatusCode::NOT_FOUND => Some(Unwanted::Cancelled),
        StatusCode::OK => match response.json::<Envelope<JobState>>().await {
            Ok(Envelope { data: JobState { state } }) if state == "cancelled" => Some(Unwanted::Cancelled),
            _ => None,
        },
        _ => None,
    }
}

async fn watch_job(token: &str, scan_id: &str) -> Unwanted {
    loop {
        sleep(check_every()).await;
        if let Some(why) = check_job(token, scan_id).await {
            return why;
        }
    }
}

pub async fn run_job(
    token: &str,
    job: Job,
    tools: FindTools<'_>,
    settings: &Settings,
    on_scan_event: OnScanEvent<'_>,
    stop: &Stop,
) -> JobEnd {
    crate::telemetry::init();
    let scan_id = job.scan_id.clone();
    let on_event = |event: Event| on_scan_event(&scan_id, event);
    let on_event: OnEvent<'_> = &on_event;
    let sink = trace::TraceSink::new(token, &job.scan_id);
    let live = live::LiveSink::new(token, &job.scan_id);
    trace::scope(sink, live::scope(live, run_traced_job(token, job, tools, settings, on_event, stop))).await
}

#[tracing::instrument(name = "scan", skip_all, fields(scan_id = %job.scan_id, state = tracing::field::Empty))]
async fn run_traced_job(
    token: &str,
    mut job: Job,
    tools: FindTools<'_>,
    settings: &Settings,
    on_event: OnEvent<'_>,
    stop: &Stop,
) -> JobEnd {
    job.new_flow = job.verify_only || runs_new_flow();
    job.model = model::chosen(&job.model);
    let label = label_of(&job.repo);
    on_event(Event::Claimed { scan_id: job.scan_id.clone(), repo: label.clone(), model: job.model.clone(), cap_usd: budget_for(&job) });

    let places = Places::of_this_computer();
    let private = places.make_private();
    let work = places.new_folder(&job.scan_id);
    let _lock = FolderLock::hold(&work);
    let (job_stopper, job_stop) = Stopper::new();
    let unwanted = std::sync::Mutex::new(None);
    let ended = {
        let running = async {
            let model_is_fit = |model: &str| if opencode_is_chosen() { Ok(()) } else { model::check_high(model) };
            match private.and_then(|()| model_is_fit(&job.model)).and_then(|()| tools()) {
                Ok(tools) => execute(token, &tools, agent_of(&tools).as_ref(), &job, settings, &places, on_event, &job_stop).await,
                Err(error) => Err(error),
            }
        };
        let watching = async {
            tokio::select! {
                _ = stop.stopped() => {}
                why = watch_job(token, &job.scan_id) => *unwanted.lock().expect("the flag is not poisoned") = Some(why),
            }
            job_stopper.stop();
            std::future::pending::<()>().await
        };
        tokio::select! {
            ended = running => ended,
            _ = watching => unreachable!("the watch never ends"),
        }
    };
    let unwanted = unwanted.into_inner().expect("the flag is not poisoned");
    let unwanted = match unwanted {
        Some(why) => Some(why),
        None => check_job(token, &job.scan_id).await,
    };
    if let Some(why) = unwanted {
        if matches!(why, Unwanted::Cancelled) {
            send_spent(token, &job.scan_id, &work).await;
        }
        let kept = work.is_dir().then(|| work.clone());
        tracing::Span::current().record("state", if matches!(why, Unwanted::Cancelled) { "cancelled" } else { "removed" });
        on_event(Event::StoppedFromElise { repo: label, kept });
        return match why {
            Unwanted::Cancelled => JobEnd::StoppedFromElise,
            Unwanted::Removed => JobEnd::Removed,
        };
    }
    let running_on = running_on(&job.model);
    let ended = ended.map_err(|error| blame_the_stop_for_any_failure_after_it(stop, error, running_on.as_deref()));
    let report = ended.unwrap_or_else(|error| failed_report(&work, error));
    let ok = report.state == "succeeded";
    tracing::Span::current().record("state", report.state);
    let message = report.error.clone().unwrap_or_default();
    let sent = send_report(token, &job.scan_id, &report).await;
    on_event(Event::ResultSent { sent: sent != Sent::No });
    let kept = tidy(&work, &report, sent == Sent::Whole);

    on_event(Event::Ended {
        ok: ok && sent == Sent::Whole,
        repo: label,
        message: match (ok, sent) {
            (_, Sent::No) => "The result could not be sent to Elise.".to_string(),
            (_, Sent::SpendOnly) => "Elise had already ended this Scan, so only what it spent was kept there.".to_string(),
            (true, Sent::Whole) => "The report was sent to Elise.".to_string(),
            (false, Sent::Whole) => message,
        },
        kept,
        job: EndedJob::Scan,
    });
    JobEnd::Ended
}

fn blame_the_stop_for_any_failure_after_it(stop: &Stop, error: String, running_on: Option<&str>) -> String {
    if stop.is_stopped() {
        match running_on {
            Some(on) => format!("{STOPPED} The agent was {on}."),
            None => STOPPED.to_string(),
        }
    } else {
        error
    }
}

// What a scan that ended in an error sends: the error, and the agent's log, which carries what the
// Phases that ran cost.
pub(super) fn failed_report(work: &Path, error: String) -> Report {
    Report {
        state: "failed",
        error: Some(tail(&error, ERROR_MAX)),
        checkout: None,
        agent_log: read_agent_log(work),
        usage: agent_runs_by_phase(work),
        files: BTreeMap::new(),
        model: model::reported(work),
    }
}

async fn send_spent(token: &str, scan_id: &str, work: &Path) {
    let usage = agent_runs_by_phase(work);
    if usage.is_empty() {
        return;
    }
    let spent = Report {
        state: "failed",
        error: None,
        checkout: None,
        agent_log: None,
        usage,
        files: BTreeMap::new(),
        model: model::reported(work),
    };
    send_report(token, scan_id, &spent).await;
}

// A finished scan cleans up after itself. A failed one keeps its folder, so the agent's own log and
// the files of the Phases that finished can be read.
pub(super) fn tidy(work: &Path, report: &Report, sent: bool) -> Option<PathBuf> {
    if report.state == "succeeded" && sent {
        let _ = fs::remove_dir_all(work);
    }
    work.is_dir().then(|| work.to_path_buf())
}

#[derive(Clone, Copy, PartialEq)]
enum Sent {
    No,
    Whole,
    SpendOnly,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Reported {
    #[serde(default)]
    spend_only: bool,
}

#[tracing::instrument(name = "engine_call", skip_all, fields(call = "report", state = report.state, attempts = tracing::field::Empty))]
async fn send_report(token: &str, scan_id: &str, report: &Report) -> Sent {
    for attempt in 1..=REPORT_TRIES {
        tracing::Span::current().record("attempts", attempt);
        let answer =
            client().post(format!("{}/runners/jobs/{}/result", engine_url(), scan_id)).bearer_auth(token).json(report).send().await;
        if let Ok(response) = answer {
            // 404 means the scan ended before this report (it timed out): sending again cannot help.
            if response.status() == StatusCode::NOT_FOUND {
                return Sent::No;
            }
            if response.status().is_success() {
                let said = response.json::<Envelope<Reported>>().await;
                return if said.is_ok_and(|said| said.data.spend_only) { Sent::SpendOnly } else { Sent::Whole };
            }
        }
        if attempt < REPORT_TRIES {
            sleep(POLL_EVERY).await;
        }
    }
    Sent::No
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_idle_wait_is_the_engines_whole_seconds_within_bounds() {
        for (sent, seconds) in [
            (Some("15"), 15),
            (Some("1"), 1),
            (None, 5),
            (Some("0"), 5),
            (Some("-3"), 5),
            (Some("1.5"), 5),
            (Some("soon"), 5),
            (Some("86400"), 300),
        ] {
            assert_eq!(idle_wait(sent), Duration::from_secs(seconds), "{sent:?}");
        }
    }
}
