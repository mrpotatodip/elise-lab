use std::sync::{Mutex, MutexGuard, PoisonError};
use tokio::sync::Notify;
use tokio::time::Instant;

const AT_ONCE: usize = 6;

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
    pub(super) at_once: usize,
    state: Mutex<HubState>,
    pub(super) changed: Notify,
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

    pub(super) fn join(&self) -> usize {
        let mut state = self.state();
        state.owners += 1;
        state.owners
    }

    pub(super) fn leave(&self, owner: usize, running: usize) {
        let mut state = self.state();
        state.running = state.running.saturating_sub(running);
        state.queues.retain(|queue| queue.owner != owner);
        for share in state.shares.iter_mut().filter(|share| share.owner == owner) {
            share.left = true;
        }
        drop(state);
        self.changed.notify_waiters();
    }

    pub(super) fn forget(&self, owner: usize) {
        self.state().shares.retain(|share| share.owner != owner);
    }

    pub(super) fn queued(&self, owner: usize, waiting: usize, first: usize) {
        let mut state = self.state();
        state.queues.retain(|queue| queue.owner != owner);
        if waiting > 0 {
            state.queues.push(Queue { owner, first });
        }
    }

    pub(super) fn first_wanted_by_others(&self, owner: usize) -> usize {
        let wanted: usize = self.state().queues.iter().filter(|queue| queue.owner != owner).map(|queue| queue.first).sum();
        wanted.min(self.at_once.saturating_sub(1))
    }

    pub(super) fn others_wait(&self, owner: usize) -> bool {
        self.state().queues.iter().any(|queue| queue.owner != owner)
    }

    pub(super) fn settle(&self) {
        self.state().shares.retain(|share| !share.left);
    }

    pub(super) fn spent_apart(&self) -> f64 {
        self.state().shares.iter().filter(|share| share.apart).map(|share| share.used_usd).sum()
    }

    pub(super) fn running(&self) -> usize {
        self.state().running
    }

    pub(super) fn room(&self) -> usize {
        self.at_once.saturating_sub(self.running())
    }

    pub(super) fn started(&self) {
        self.state().running += 1;
    }

    pub(super) fn finished(&self) {
        let mut state = self.state();
        state.running = state.running.saturating_sub(1);
        drop(state);
        self.changed.notify_waiters();
    }

    pub(super) fn ending(&self) -> Option<String> {
        self.state().ending.clone()
    }

    pub(super) fn end_with(&self, why: impl FnOnce() -> String) {
        self.state().ending.get_or_insert_with(why);
        self.changed.notify_waiters();
    }

    pub(super) fn held_until(&self) -> Option<Instant> {
        self.state().held_until
    }

    pub(super) fn hold_until(&self, until: Option<Instant>) {
        self.state().held_until = until;
    }

    pub(super) fn publish(&self, owner: usize, pool_usd: f64, used_usd: f64, apart: bool) {
        let mut state = self.state();
        match state.shares.iter_mut().find(|share| share.owner == owner) {
            Some(share) => share.used_usd = used_usd,
            None => state.shares.push(Share { owner, pool_usd, used_usd, apart, left: false }),
        }
    }

    pub(super) fn used_by_others(&self, owner: usize, pool_usd: f64) -> f64 {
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
