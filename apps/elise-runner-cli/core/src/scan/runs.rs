use super::agent::{claude_command, last_result, start_when_free};
use super::agent_runs::record_agent_run;
use super::claude_failure::{account_message, crashes_message, failure_of, limit_message, outage_message, Failure};
use super::control::{Stop, STOPPED};
use super::files::{append_to_log, tail};
use super::job::Job;
use super::kept_answers::{drop_answer, keep_answer, KeptAnswers};
use super::limits::read_only_args;
use super::phases::{Halt, Limit};
use super::runner_phase::{MONEY, NOT_CHECKED};
use super::spend::{cost_of, money, Spent};
use super::tools::Tools;
use crate::trace;
use futures_util::stream::{FuturesUnordered, StreamExt};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::time::{sleep_until, timeout, Instant};

pub(super) const AT_ONCE: usize = 6;
pub(super) const HELD_EXTENSION: &str = "held";
const OUTAGES_IN_A_ROW: u32 = 3;
const LEAST_USD: f64 = 0.5;
const SHORT_CACHE_VARIABLE: &str = "FORCE_PROMPT_CACHING_5M";
const LONG_CACHE_VARIABLE: &str = "ENABLE_PROMPT_CACHING_1H";
const NO_ANSWER_ENDS: [&str; 2] = ["error_max_structured_output_retries", "error_max_turns"];

pub(super) struct Ask {
    pub(super) key: String,
    pub(super) job: Value,
    pub(super) prompt: String,
    pub(super) schema: &'static str,
}

pub(super) struct Limits {
    pub(super) phase: &'static str,
    pub(super) pool_usd: f64,
    pub(super) minute: Duration,
    pub(super) run_minutes: u64,
    pub(super) phase_minutes: u64,
}

pub(super) struct Reply {
    pub(super) answer: Value,
    waiting: Waiting,
}

impl Reply {
    pub(super) fn key(&self) -> &str {
        &self.waiting.ask.key
    }

    pub(super) fn is_saved(&self) -> bool {
        self.waiting.from_an_earlier_scan
    }

    pub(super) fn may_keep_part(&self) -> bool {
        self.waiting.refused.is_some() || self.waiting.kept_in_part
    }
}

pub(super) enum GaveUp {
    Unusable(String),
    NoMoney,
}

impl GaveUp {
    pub(super) fn gap(&self) -> &'static str {
        match self {
            GaveUp::NoMoney => MONEY,
            GaveUp::Unusable(_) => NOT_CHECKED,
        }
    }
}

pub(super) enum Turn {
    Answered(Reply),
    GaveUp { key: String, why: GaveUp },
}

struct Waiting {
    ask: Ask,
    refused: Option<String>,
    capped_at: Option<f64>,
    from_an_earlier_scan: bool,
    kept_in_part: bool,
    crashed: Option<String>,
    outages: u32,
}

enum RunEnd {
    Exited { success: bool, code: i32 },
    TimedOut { phase_was_over: bool },
    Stopped,
    Broken(String),
}

struct Finished {
    waiting: Waiting,
    reserved: f64,
    end: RunEnd,
    log: String,
    errors: String,
    held_file: PathBuf,
}

type Running<'a> = Pin<Box<dyn Future<Output = Finished> + Send + 'a>>;

#[derive(Clone, Copy)]
struct Place<'a> {
    tools: &'a Tools,
    work: &'a Path,
    job: &'a Job,
    stop: &'a Stop,
}

pub(super) struct AgentRuns<'a> {
    place: Place<'a>,
    limits: Limits,
    deadline: Instant,
    waiting: VecDeque<Waiting>,
    running: FuturesUnordered<Running<'a>>,
    ready: VecDeque<Turn>,
    kept: KeptAnswers,
    started: HashMap<String, u32>,
    reserved: f64,
    out_of_time: bool,
    spare_shares: usize,
    held_until: Option<Instant>,
    ending: Option<String>,
    suspected: Vec<(String, String)>,
}

impl<'a> AgentRuns<'a> {
    pub(super) fn new(tools: &'a Tools, work: &'a Path, job: &'a Job, stop: &'a Stop, limits: Limits) -> AgentRuns<'a> {
        AgentRuns {
            place: Place { tools, work, job, stop },
            deadline: Instant::now() + limits.minute * (limits.phase_minutes as u32),
            limits,
            waiting: VecDeque::new(),
            running: FuturesUnordered::new(),
            ready: VecDeque::new(),
            kept: KeptAnswers::read(work),
            started: HashMap::new(),
            reserved: 0.0,
            out_of_time: false,
            spare_shares: 1,
            held_until: None,
            ending: None,
            suspected: Vec::new(),
        }
    }

    pub(super) fn hold_nothing_back(&mut self) {
        self.spare_shares = 0;
    }

    pub(super) fn kept_keys(&self) -> impl Iterator<Item = &str> {
        self.kept.keys()
    }

    pub(super) fn kept_key(&self, job: &Value) -> Option<String> {
        self.kept.key_of(job)
    }

    pub(super) fn ask(&mut self, ask: Ask) {
        let kept = self.kept.take(&ask.key, &ask.job);
        let kept_in_part = kept.as_ref().is_some_and(|(_, in_part)| *in_part);
        let waiting =
            Waiting { ask, refused: None, capped_at: None, from_an_earlier_scan: kept.is_some(), kept_in_part, crashed: None, outages: 0 };
        match kept {
            Some((answer, _)) => self.ready.push_back(Turn::Answered(Reply { answer, waiting })),
            None => self.waiting.push_back(waiting),
        }
    }

    pub(super) async fn next(&mut self, spent: &mut Spent) -> Result<Option<Turn>, Halt> {
        loop {
            if self.place.stop.is_stopped() {
                self.drain(spent).await;
                return Err(Halt::Failed(STOPPED.to_string()));
            }
            if let Some(turn) = self.ready.pop_front() {
                return Ok(Some(turn));
            }
            if !self.is_closing() {
                self.start_waiting(spent)?;
            }
            if !self.ready.is_empty() {
                continue;
            }
            let pause = self.pause();
            if self.running.is_empty() && pause.is_none() {
                if let Some(why) = self.ending.take() {
                    return Err(Halt::Failed(why));
                }
                if let Some((_, said)) = self.suspected.last() {
                    return Err(Halt::Failed(crashes_message(self.limits.phase, said)));
                }
                return if self.out_of_time { Err(self.time_limit()) } else { Ok(None) };
            }
            let finished = tokio::select! {
                Some(finished) = self.running.next() => finished,
                _ = sleep_until(pause.unwrap_or(self.deadline)), if pause.is_some() => continue,
                _ = self.place.stop.stopped() => continue,
            };
            if let Some(turn) = self.finished(finished, spent)? {
                return Ok(Some(turn));
            }
        }
    }

    fn is_closing(&self) -> bool {
        self.ending.is_some() || !self.suspected.is_empty()
    }

    fn pause(&self) -> Option<Instant> {
        let wanted = !self.is_closing() && !self.out_of_time && !self.waiting.is_empty();
        self.held_until.filter(|_| wanted).map(|until| until.min(self.deadline))
    }

    pub(super) fn keep(&self, reply: &Reply) -> Result<(), String> {
        keep_answer(self.place.work, reply.key(), &reply.waiting.ask.job, &reply.answer, reply.may_keep_part())
    }

    pub(super) fn refuse(&mut self, reply: Reply, why: String) {
        let mut waiting = reply.waiting;
        if waiting.from_an_earlier_scan {
            drop_answer(self.place.work, &waiting.ask.key);
            waiting.from_an_earlier_scan = false;
            waiting.kept_in_part = false;
            self.waiting.push_front(waiting);
        } else {
            self.refuse_waiting(waiting, why);
        }
    }

    fn refuse_waiting(&mut self, mut waiting: Waiting, why: String) {
        if waiting.refused.is_some() {
            self.ready.push_back(Turn::GaveUp { key: waiting.ask.key, why: GaveUp::Unusable(why) });
        } else {
            waiting.refused = Some(why);
            self.waiting.push_front(waiting);
        }
    }

    fn start_waiting(&mut self, spent: &Spent) -> Result<(), Halt> {
        while self.running.len() < AT_ONCE {
            let Some(capped_at) = self.waiting.front().map(|waiting| waiting.capped_at) else {
                return Ok(());
            };
            let left = self.deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                self.out_of_time = true;
                return Ok(());
            }
            if self.held_until.is_some_and(|until| until > Instant::now()) {
                return Ok(());
            }
            self.held_until = None;
            let free = money(self.limits.pool_usd - spent.used() - self.reserved);
            let alone = self.running.is_empty();
            if free > 0.0 && free < LEAST_USD && !alone {
                return Ok(());
            }
            let startable = (AT_ONCE - self.running.len()).min(self.waiting.len());
            let share = if alone && self.waiting.len() == 1 {
                let for_a_retry = if capped_at.is_some() { 0.0 } else { self.spare_shares as f64 * LEAST_USD };
                free - for_a_retry
            } else {
                free / (startable + self.spare_shares) as f64
            };
            let mut take = share.max(LEAST_USD.min(free));
            if let Some(before) = capped_at {
                take = take.max(free.min(2.0 * before));
            }
            let take = money(take.min(free));
            if take <= 0.0 || capped_at.is_some_and(|before| take <= before) {
                if !alone {
                    return Ok(());
                }
                if let Some(waiting) = self.waiting.pop_front() {
                    let why = waiting.crashed.map_or(GaveUp::NoMoney, GaveUp::Unusable);
                    self.ready.push_back(Turn::GaveUp { key: waiting.ask.key, why });
                }
                continue;
            }
            let Some(waiting) = self.waiting.pop_front() else {
                return Ok(());
            };
            let number = self.started.entry(waiting.ask.key.clone()).or_default();
            *number += 1;
            let name = format!("agent-{}-{}-{number}", self.limits.phase, waiting.ask.key);
            self.reserved += take;
            let run = self.limits.minute * (self.limits.run_minutes as u32);
            let limit = run.min(left);
            let phase_was_over = left <= run;
            self.running.push(Box::pin(run_once(self.place, waiting, name, take, limit, phase_was_over)));
        }
        Ok(())
    }

    fn time_limit(&self) -> Halt {
        let minutes = self.limits.phase_minutes;
        Halt::Limit {
            limit: Limit::Time { minutes },
            phase: self.limits.phase.to_string(),
            message: super::spend::timed_out_message(&format!("The {} phase", self.limits.phase), minutes),
        }
    }

    fn account(&mut self, finished: &Finished, spent: &mut Spent) -> Option<Value> {
        self.reserved = money(self.reserved - finished.reserved).max(0.0);
        append_to_log(self.place.work, &finished.log);
        let result = last_result(&finished.log);
        let held = match result.as_ref().filter(|result| cost_of(result).is_some()) {
            Some(result) => {
                record_agent_run(self.place.work, self.limits.phase, result);
                spent.add(result);
                false
            }
            None if matches!(finished.end, RunEnd::Exited { success: false, .. }) && !the_model_answered(&finished.log) => false,
            None => {
                spent.hold(finished.reserved);
                true
            }
        };
        if !held {
            let _ = fs::remove_file(&finished.held_file);
        }
        result
    }

    async fn drain(&mut self, spent: &mut Spent) {
        while let Some(finished) = self.running.next().await {
            self.account(&finished, spent);
        }
    }

    fn answered(&mut self, spent: &mut Spent) {
        spent.crashed_out = false;
        for (key, said) in self.suspected.drain(..) {
            self.ready.push_back(Turn::GaveUp { key, why: GaveUp::Unusable(said) });
        }
    }

    fn failed(&mut self, mut waiting: Waiting, failure: Failure, spent: &mut Spent) {
        let phase = self.limits.phase;
        match failure {
            Failure::Account(said) => {
                self.ending.get_or_insert_with(|| account_message(phase, &said));
            }
            Failure::UsageLimit { said, resets_at } => {
                self.ending.get_or_insert_with(|| limit_message(phase, &said, resets_at.as_deref()));
            }
            Failure::Outage(said) => {
                waiting.outages += 1;
                if waiting.outages >= OUTAGES_IN_A_ROW {
                    self.ending.get_or_insert_with(|| outage_message(phase, waiting.outages, &said));
                } else {
                    self.held_until = Some(Instant::now() + outage_wait(self.limits.minute) * waiting.outages);
                    self.waiting.push_front(waiting);
                }
            }
            Failure::Crash(said) => {
                waiting.outages = 0;
                if waiting.crashed.is_some() {
                    if std::mem::replace(&mut spent.crashed_out, true) {
                        self.suspected.push((waiting.ask.key, said));
                    } else {
                        self.ready.push_back(Turn::GaveUp { key: waiting.ask.key, why: GaveUp::Unusable(said) });
                    }
                } else {
                    waiting.crashed = Some(said);
                    self.waiting.push_front(waiting);
                }
            }
        }
    }

    fn finished(&mut self, finished: Finished, spent: &mut Spent) -> Result<Option<Turn>, Halt> {
        let result = self.account(&finished, spent);
        let Finished { mut waiting, reserved, end, log, errors, held_file: _ } = finished;
        let phase = self.limits.phase;
        match end {
            RunEnd::Stopped => Ok(None),
            RunEnd::Broken(why) => Err(Halt::Failed(why)),
            RunEnd::TimedOut { phase_was_over: true } => {
                self.out_of_time = true;
                Ok(None)
            }
            RunEnd::TimedOut { phase_was_over: false } => {
                waiting.outages = 0;
                let why = format!("the run was stopped after {} minutes without an answer", self.limits.run_minutes);
                self.refuse_waiting(waiting, why);
                Ok(None)
            }
            RunEnd::Exited { success, code } => {
                let ended = result.as_ref().and_then(|result| result["subtype"].as_str()).unwrap_or_default();
                let capped = ended == "error_max_budget_usd";
                let no_answer = NO_ANSWER_ENDS.contains(&ended);
                let failed = !capped && !no_answer && (!success || result.as_ref().is_some_and(|result| result["is_error"] == true));
                if !failed {
                    self.answered(spent);
                }
                if capped {
                    if waiting.capped_at.is_some() {
                        self.ready.push_back(Turn::GaveUp { key: waiting.ask.key, why: GaveUp::NoMoney });
                    } else {
                        waiting.capped_at = Some(reserved);
                        self.waiting.push_front(waiting);
                    }
                    return Ok(None);
                }
                if no_answer {
                    waiting.outages = 0;
                    self.refuse_waiting(waiting, "the run ended without an answer in the asked shape".to_string());
                    return Ok(None);
                }
                if failed {
                    self.failed(waiting, failure_of(code, result.as_ref(), &log, &errors), spent);
                    return Ok(None);
                }
                waiting.outages = 0;
                let Some(result) = result.filter(|result| cost_of(result).is_some()) else {
                    return Err(Halt::Failed(format!("A run of the {phase} phase reported no usable total_cost_usd, so this runner cannot tell what is left of the Budget cap and stopped the audit. Agent output: {}", tail(log.trim(), 1500))));
                };
                match answer_of(&result) {
                    Some(answer) => Ok(Some(Turn::Answered(Reply { answer, waiting }))),
                    None => {
                        self.refuse_waiting(waiting, "the answer was not one JSON object".to_string());
                        Ok(None)
                    }
                }
            }
        }
    }
}

fn the_model_answered(log: &str) -> bool {
    log.lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .any(|line| line["type"] == "assistant" && line["message"]["model"] != "<synthetic>")
}

fn outage_wait(minute: Duration) -> Duration {
    #[cfg(debug_assertions)]
    if let Some(millis) = std::env::var("ELISE_OUTAGE_WAIT_MS").ok().and_then(|text| text.parse().ok()) {
        return Duration::from_millis(millis);
    }
    minute / 2
}

fn answer_of(result: &Value) -> Option<Value> {
    let given = &result["structured_output"];
    if given.is_object() {
        return Some(given.clone());
    }
    serde_json::from_str::<Value>(result["result"].as_str()?.trim()).ok().filter(Value::is_object)
}

fn prompt_of(waiting: &Waiting) -> String {
    match &waiting.refused {
        Some(why) => format!(
            "{}\n\nYour earlier answer to this was refused: {}\nDo the work again and answer without that mistake.",
            waiting.ask.prompt, why
        ),
        None => waiting.ask.prompt.clone(),
    }
}

async fn run_once(place: Place<'_>, waiting: Waiting, name: String, reserved: f64, limit: Duration, phase_was_over: bool) -> Finished {
    let log_path = place.work.join(format!("{name}.log"));
    let err_path = place.work.join(format!("{name}.err"));
    let held_file = place.work.join(format!("{name}.{HELD_EXTENSION}"));
    let ran = match fs::write(&held_file, reserved.to_string()) {
        Ok(()) => spawn_and_wait(place, &waiting, &log_path, &err_path, reserved, limit).await,
        Err(e) => Err(format!("Could not save the money held for an Agent run: {e}")),
    };
    let end = match ran {
        Ok(Waited::Exited { success, code }) => RunEnd::Exited { success, code },
        Ok(Waited::TimedOut) => RunEnd::TimedOut { phase_was_over },
        Ok(Waited::Stopped) => RunEnd::Stopped,
        Err(why) => RunEnd::Broken(why),
    };
    let read = |path: &PathBuf| fs::read_to_string(path).unwrap_or_default();
    Finished { waiting, reserved, end, log: read(&log_path), errors: read(&err_path), held_file }
}

enum Waited {
    Exited { success: bool, code: i32 },
    TimedOut,
    Stopped,
}

async fn spawn_and_wait(
    place: Place<'_>,
    waiting: &Waiting,
    log_path: &Path,
    err_path: &Path,
    budget_usd: f64,
    limit: Duration,
) -> Result<Waited, String> {
    if place.stop.is_stopped() {
        return Ok(Waited::Stopped);
    }
    let open = |path: &Path| fs::File::create(path).map_err(|e| format!("Could not open the agent log: {e}"));
    let (log, err) = (open(log_path)?, open(err_path)?);
    let mut command = claude_command(place.tools)?;
    command
        .args(read_only_args(place.job, waiting.ask.schema, budget_usd))
        .env(SHORT_CACHE_VARIABLE, "1")
        .env_remove(LONG_CACHE_VARIABLE)
        .current_dir(place.work)
        .stdin(Stdio::piped())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(err))
        .kill_on_drop(true);
    let mut child = start_when_free(|| command.spawn()).await.map_err(|e| format!("Could not start Claude Code: {e}"))?;
    let stdin = child.stdin.take();
    let prompt = prompt_of(waiting);
    let following = trace::follow_within(log_path);
    let ran = async {
        if let Some(mut stdin) = stdin {
            let _ = stdin.write_all(prompt.as_bytes()).await;
        }
        child.wait().await
    };
    let waited = tokio::select! {
        waited = timeout(limit, ran) => match waited {
            Ok(Ok(status)) => Ok(Waited::Exited { success: status.success(), code: status.code().unwrap_or(-1) }),
            Ok(Err(e)) => Err(format!("Claude Code stopped unexpectedly: {e}")),
            Err(_) => Ok(Waited::TimedOut),
        },
        _ = place.stop.stopped() => Ok(Waited::Stopped),
    };
    if !matches!(waited, Ok(Waited::Exited { .. })) {
        let _ = child.kill().await;
    }
    if let Some(following) = following {
        following.finish().await;
    }
    waited
}
