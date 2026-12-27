use super::agent::{Access, AgentOutcome, End, FailureKind, StoppedBy, Trace};
use super::agent_runs::record_agent_run;
use super::control::STOPPED;
use super::files::tail;
use super::kept_answers::{drop_answer, keep_answer, KeptAnswers};
use super::phases::{Halt, Limit, ScanPlace};
use super::runner_phase::{MONEY, NOT_CHECKED};
use super::spend::{money, Spent};
use futures_util::stream::{FuturesUnordered, StreamExt};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use tokio::sync::Notify;
use tokio::time::{sleep_until, Instant};

const AT_ONCE: usize = 6;
pub(super) const HELD_EXTENSION: &str = "held";
const OUTAGES_IN_A_ROW: u32 = 3;
const LEAST_USD: f64 = 0.5;

struct Share {
    owner: usize,
    pool_usd: f64,
    used_usd: f64,
    apart: bool,
    left: bool,
}

#[derive(Default)]
struct HubState {
    running: usize,
    ending: Option<String>,
    held_until: Option<Instant>,
    shares: Vec<Share>,
    queues: Vec<Queue>,
    owners: usize,
}

struct Queue {
    owner: usize,
    first: usize,
}

pub(super) struct Hub {
    at_once: usize,
    state: Mutex<HubState>,
    changed: Notify,
}

impl Hub {
    pub(super) fn new() -> Hub {
        Hub::with_limit(at_once_limit())
    }

    pub(super) fn with_limit(at_once: usize) -> Hub {
        Hub { at_once, state: Mutex::new(HubState::default()), changed: Notify::new() }
    }

    fn state(&self) -> MutexGuard<'_, HubState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn join(&self) -> usize {
        let mut state = self.state();
        state.owners += 1;
        state.owners
    }

    fn leave(&self, owner: usize, running: usize) {
        let mut state = self.state();
        state.running = state.running.saturating_sub(running);
        state.queues.retain(|queue| queue.owner != owner);
        for share in state.shares.iter_mut().filter(|share| share.owner == owner) {
            share.left = true;
        }
        drop(state);
        self.changed.notify_waiters();
    }

    fn forget(&self, owner: usize) {
        self.state().shares.retain(|share| share.owner != owner);
    }

    fn queued(&self, owner: usize, waiting: usize, first: usize) {
        let mut state = self.state();
        state.queues.retain(|queue| queue.owner != owner);
        if waiting > 0 {
            state.queues.push(Queue { owner, first });
        }
    }

    fn first_wanted_by_others(&self, owner: usize) -> usize {
        let wanted: usize = self.state().queues.iter().filter(|queue| queue.owner != owner).map(|queue| queue.first).sum();
        wanted.min(self.at_once.saturating_sub(1))
    }

    fn others_wait(&self, owner: usize) -> bool {
        self.state().queues.iter().any(|queue| queue.owner != owner)
    }

    pub(super) fn settle(&self) {
        self.state().shares.retain(|share| !share.left);
    }

    pub(super) fn spent_apart(&self) -> f64 {
        self.state().shares.iter().filter(|share| share.apart).map(|share| share.used_usd).sum()
    }

    fn running(&self) -> usize {
        self.state().running
    }

    fn room(&self) -> usize {
        self.at_once.saturating_sub(self.running())
    }

    fn started(&self) {
        self.state().running += 1;
    }

    fn finished(&self) {
        let mut state = self.state();
        state.running = state.running.saturating_sub(1);
        drop(state);
        self.changed.notify_waiters();
    }

    fn ending(&self) -> Option<String> {
        self.state().ending.clone()
    }

    fn end_with(&self, why: impl FnOnce() -> String) {
        self.state().ending.get_or_insert_with(why);
        self.changed.notify_waiters();
    }

    fn held_until(&self) -> Option<Instant> {
        self.state().held_until
    }

    fn hold_until(&self, until: Option<Instant>) {
        self.state().held_until = until;
    }

    fn publish(&self, owner: usize, pool_usd: f64, used_usd: f64, apart: bool) {
        let mut state = self.state();
        match state.shares.iter_mut().find(|share| share.owner == owner) {
            Some(share) => share.used_usd = used_usd,
            None => state.shares.push(Share { owner, pool_usd, used_usd, apart, left: false }),
        }
    }

    fn used_by_others(&self, owner: usize, pool_usd: f64) -> f64 {
        let state = self.state();
        let widest = state.shares.iter().map(|share| share.pool_usd).fold(pool_usd, f64::max);
        let others: f64 = state.shares.iter().filter(|share| share.owner != owner).map(|share| share.used_usd).sum();
        (others - (widest - pool_usd)).max(0.0)
    }
}

fn at_once_limit() -> usize {
    #[cfg(debug_assertions)]
    if let Some(limit) = std::env::var("ELISE_AGENTS_AT_ONCE").ok().and_then(|text| text.parse().ok()).filter(|limit| *limit > 0) {
        return limit;
    }
    AT_ONCE
}

pub(super) struct Ask {
    pub(super) key: String,
    pub(super) job: Value,
    pub(super) prompt: String,
    pub(super) schema: &'static str,
    pub(super) files: bool,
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

struct Finished {
    waiting: Waiting,
    reserved: f64,
    ran: Result<AgentOutcome, String>,
    phase_was_over: bool,
    held_file: PathBuf,
}

type Running<'a> = Pin<Box<dyn Future<Output = Finished> + Send + 'a>>;

pub(super) struct AgentRuns<'a> {
    place: ScanPlace<'a>,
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
    apart: bool,
    asks_first: bool,
    own_limit_usd: Option<f64>,
    run_ceiling_usd: Option<f64>,
    suspected: Vec<(String, String)>,
    hub: &'a Hub,
    owner: usize,
}

impl Drop for AgentRuns<'_> {
    fn drop(&mut self) {
        self.hub.leave(self.owner, self.running.len());
    }
}

impl<'a> AgentRuns<'a> {
    pub(super) fn new(place: ScanPlace<'a>, limits: Limits, hub: &'a Hub) -> AgentRuns<'a> {
        AgentRuns {
            hub,
            owner: hub.join(),
            place,
            deadline: Instant::now() + limits.minute * (limits.phase_minutes as u32),
            limits,
            waiting: VecDeque::new(),
            running: FuturesUnordered::new(),
            ready: VecDeque::new(),
            kept: KeptAnswers::read(place.work),
            started: HashMap::new(),
            reserved: 0.0,
            out_of_time: false,
            spare_shares: 1,
            apart: false,
            asks_first: false,
            own_limit_usd: None,
            run_ceiling_usd: None,
            suspected: Vec::new(),
        }
    }

    pub(super) fn hold_nothing_back(&mut self) {
        self.spare_shares = 0;
    }

    pub(super) fn asks_slots_first(&mut self) {
        self.asks_first = true;
    }

    pub(super) fn leaves_the_queue(&self) {
        self.hub.queued(self.owner, 0, 0);
    }

    fn has_its_fair_share(&self) -> bool {
        self.running.len() >= (self.hub.at_once / 2).max(1)
    }

    fn publish_queue(&self) {
        let first = if self.asks_first && !self.has_its_fair_share() && !self.is_closing() { self.waiting.len() } else { 0 };
        self.hub.queued(self.owner, self.waiting.len(), first);
    }

    pub(super) fn start_now(&mut self, spent: &Spent) -> Result<(), Halt> {
        if self.is_closing() {
            return Ok(());
        }
        let started = self.start_waiting(spent);
        self.publish_queue();
        started
    }

    pub(super) fn spend_at_most(&mut self, usd: f64) {
        self.own_limit_usd = Some(usd);
    }

    pub(super) fn keep_each_run_within(&mut self, usd: f64) {
        self.run_ceiling_usd = Some(usd);
    }

    pub(super) fn has_a_ready_turn(&self) -> bool {
        !self.ready.is_empty()
    }

    pub(super) fn spends_apart(&mut self) {
        self.apart = true;
    }

    pub(super) fn is_counted_elsewhere(&self) {
        self.hub.forget(self.owner);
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
        self.publish_queue();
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
            let hub = self.hub;
            let changed = hub.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            if !self.is_closing() {
                let started = self.start_waiting(spent);
                self.publish_queue();
                started?;
            }
            if !self.ready.is_empty() {
                continue;
            }
            let pause = self.pause();
            let blocked = self.running.is_empty()
                && pause.is_none()
                && !self.waiting.is_empty()
                && !self.is_closing()
                && !self.out_of_time
                && hub.running() > 0;
            if self.running.is_empty() && pause.is_none() && !blocked {
                if let Some(why) = self.hub.ending() {
                    return Err(Halt::Failed(why));
                }
                if let Some((_, said)) = self.suspected.last() {
                    return Err(Halt::Failed(self.place.agent.stop_message(self.limits.phase, StoppedBy::KeptCrashing, said)));
                }
                return if self.out_of_time { Err(self.time_limit()) } else { Ok(None) };
            }
            let wants_room = !self.waiting.is_empty() && !self.is_closing() && !self.out_of_time;
            let finished = tokio::select! {
                Some(finished) = self.running.next() => finished,
                _ = sleep_until(pause.unwrap_or(self.deadline)), if pause.is_some() => continue,
                _ = self.place.stop.stopped() => continue,
                _ = &mut changed, if blocked || wants_room => continue,
                _ = sleep_until(self.deadline), if blocked => continue,
            };
            if let Some(turn) = self.finished(finished, spent)? {
                return Ok(Some(turn));
            }
        }
    }

    fn is_closing(&self) -> bool {
        self.hub.ending().is_some() || !self.suspected.is_empty()
    }

    fn pause(&self) -> Option<Instant> {
        let wanted = !self.is_closing() && !self.out_of_time && !self.waiting.is_empty();
        self.hub.held_until().filter(|_| wanted).map(|until| until.min(self.deadline))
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
        while self.hub.room() > self.hub.first_wanted_by_others(self.owner) {
            if self.asks_first && self.has_its_fair_share() && self.hub.others_wait(self.owner) {
                return Ok(());
            }
            let Some(capped_at) = self.waiting.front().map(|waiting| waiting.capped_at) else {
                return Ok(());
            };
            let left = self.deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                self.out_of_time = true;
                return Ok(());
            }
            if self.hub.held_until().is_some_and(|until| until > Instant::now()) {
                return Ok(());
            }
            self.hub.hold_until(None);
            let others = self.hub.used_by_others(self.owner, self.limits.pool_usd);
            let mut free = money(self.limits.pool_usd - spent.used() - self.reserved - others);
            if let Some(limit) = self.own_limit_usd {
                let own_left = money(limit - (spent.used() - spent.before) - self.reserved);
                if own_left < LEAST_USD {
                    if self.reserved > 0.0 {
                        return Ok(());
                    }
                    if let Some(waiting) = self.waiting.pop_front() {
                        self.ready.push_back(Turn::GaveUp { key: waiting.ask.key, why: GaveUp::NoMoney });
                    }
                    continue;
                }
                free = free.min(own_left);
            }
            let alone = self.hub.running() == 0;
            if free > 0.0 && free < LEAST_USD && !alone {
                return Ok(());
            }
            let startable = self.hub.room().min(self.waiting.len());
            let share = if alone && self.waiting.len() == 1 {
                let for_a_retry = if capped_at.is_some() { 0.0 } else { self.spare_shares as f64 * LEAST_USD };
                free - for_a_retry
            } else {
                free / (startable + self.spare_shares) as f64
            };
            let share = match (self.run_ceiling_usd, capped_at) {
                (Some(ceiling), None) => share.min(ceiling),
                _ => share,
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
            self.hub.started();
            self.publish(spent);
            let run = self.limits.minute * (self.limits.run_minutes as u32);
            let limit = run.min(left);
            let phase_was_over = left <= run;
            self.running.push(Box::pin(run_once(self.place, waiting, self.limits.phase, name, take, limit, phase_was_over)));
        }
        Ok(())
    }

    pub(super) fn publish(&self, spent: &Spent) {
        self.hub.publish(self.owner, self.limits.pool_usd, spent.used() - spent.before + self.reserved, self.apart);
    }

    fn time_limit(&self) -> Halt {
        let minutes = self.limits.phase_minutes;
        Halt::Limit {
            limit: Limit::Time { minutes },
            phase: self.limits.phase.to_string(),
            message: super::spend::timed_out_message(&format!("The {} phase", self.limits.phase), minutes),
        }
    }

    fn account(&mut self, finished: &Finished, spent: &mut Spent) {
        self.reserved = money(self.reserved - finished.reserved).max(0.0);
        self.hub.finished();
        let outcome = finished.ran.as_ref().ok();
        if let Some(outcome) = outcome {
            record_agent_run(self.place.work, self.limits.phase, outcome);
        }
        let held = match outcome.and_then(|outcome| outcome.usage.as_ref()).filter(|usage| usage.cost_usd.is_some()) {
            Some(usage) => {
                spent.add_in(self.limits.phase, usage);
                false
            }
            None if outcome.is_some_and(|outcome| !outcome.may_have_spent) => false,
            None => {
                spent.hold(self.limits.phase, finished.reserved);
                true
            }
        };
        if !held {
            let _ = fs::remove_file(&finished.held_file);
        }
        self.publish(spent);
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

    fn failed(&mut self, mut waiting: Waiting, kind: FailureKind, said: String, spent: &mut Spent) {
        let phase = self.limits.phase;
        let agent = self.place.agent;
        match kind {
            FailureKind::SignedOut => {
                self.hub.end_with(|| agent.stop_message(phase, StoppedBy::SignedOut, &said));
            }
            FailureKind::LimitReached { resets_at } => {
                let why = StoppedBy::LimitReached { resets_at: resets_at.as_deref() };
                self.hub.end_with(|| agent.stop_message(phase, why, &said));
            }
            FailureKind::UnfitModel => {
                self.hub.end_with(|| said);
            }
            FailureKind::Overloaded => {
                waiting.outages += 1;
                if waiting.outages >= OUTAGES_IN_A_ROW {
                    let why = StoppedBy::Overloaded { times: waiting.outages };
                    self.hub.end_with(|| agent.stop_message(phase, why, &said));
                } else {
                    self.hub.hold_until(Some(Instant::now() + outage_wait(self.limits.minute) * waiting.outages));
                    self.waiting.push_front(waiting);
                }
            }
            FailureKind::Other => {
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
        self.account(&finished, spent);
        let Finished { mut waiting, reserved, ran, phase_was_over, held_file: _ } = finished;
        let phase = self.limits.phase;
        let outcome = match ran {
            Err(why) if why == STOPPED => return Ok(None),
            Err(why) => return Err(Halt::Failed(why)),
            Ok(outcome) => outcome,
        };
        match outcome.end {
            End::Stopped => Ok(None),
            End::TimedOut { .. } if phase_was_over => {
                self.out_of_time = true;
                Ok(None)
            }
            End::TimedOut { .. } => {
                waiting.outages = 0;
                let why = format!("the run was stopped after {} minutes without an answer", self.limits.run_minutes);
                self.refuse_waiting(waiting, why);
                Ok(None)
            }
            End::Failed { kind, said } => {
                self.failed(waiting, kind, said, spent);
                Ok(None)
            }
            End::BudgetSpent => {
                self.answered(spent);
                if waiting.capped_at.is_some() {
                    self.ready.push_back(Turn::GaveUp { key: waiting.ask.key, why: GaveUp::NoMoney });
                } else {
                    waiting.capped_at = Some(reserved);
                    self.waiting.push_front(waiting);
                }
                Ok(None)
            }
            End::NoAnswer => {
                self.answered(spent);
                waiting.outages = 0;
                self.refuse_waiting(waiting, "the run ended without an answer in the asked shape".to_string());
                Ok(None)
            }
            End::Done => {
                self.answered(spent);
                waiting.outages = 0;
                if outcome.usage.as_ref().and_then(|usage| usage.cost_usd).is_none() {
                    let log = fs::read_to_string(&outcome.log).unwrap_or_default();
                    return Err(Halt::Failed(format!("A run of the {phase} phase reported no usable total_cost_usd, so this runner cannot tell what is left of the Budget cap and stopped the audit. Agent output: {}", tail(log.trim(), 1500))));
                }
                match outcome.answer {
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

fn outage_wait(minute: Duration) -> Duration {
    #[cfg(debug_assertions)]
    if let Some(millis) = std::env::var("ELISE_OUTAGE_WAIT_MS").ok().and_then(|text| text.parse().ok()) {
        return Duration::from_millis(millis);
    }
    minute / 2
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

async fn run_once(
    place: ScanPlace<'_>,
    waiting: Waiting,
    phase: &str,
    name: String,
    reserved: f64,
    limit: Duration,
    phase_was_over: bool,
) -> Finished {
    let held_file = place.work.join(format!("{name}.{HELD_EXTENSION}"));
    let prompt = prompt_of(&waiting);
    let ran = match fs::write(&held_file, reserved.to_string()) {
        Ok(()) => {
            let access = Access::ReadOnly { answer_schema: waiting.ask.schema, files: waiting.ask.files };
            place.agent.run(place.agent_run(access, &prompt, reserved, limit, &name, Trace::InPhase(phase))).await
        }
        Err(e) => Err(format!("Could not save the money held for an Agent run: {e}")),
    };
    Finished { waiting, reserved, ran, phase_was_over, held_file }
}
