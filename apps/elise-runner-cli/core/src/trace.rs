use crate::engine::{client, engine_url};
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Notify;
use tokio::task::JoinHandle;
use tokio::time::{sleep, timeout};

const SEND_EVERY: Duration = Duration::from_millis(2500);
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(5);
const FINISH_TIMEOUT: Duration = Duration::from_secs(2);
const BATCH_MAX: usize = 500;
const ENTRIES_MAX: usize = 5000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Label {
    Reasoning,
    ReadingFiles,
    Searching,
    RunningCommand,
    Writing,
    CallingTool,
    PhaseStarted,
    PhaseEnded,
}

pub type Classify = fn(&str) -> Vec<Label>;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: String,
    label: Label,
    phase: Option<String>,
    started_at: String,
    ended_at: String,
    count: u32,
}

#[derive(Default)]
struct State {
    entries: Vec<Entry>,
    changed: BTreeSet<usize>,
    last_of: HashMap<Option<String>, usize>,
    found: Option<u32>,
    found_changed: bool,
}

fn batch_body(entries: &[Entry], found: Option<u32>) -> serde_json::Value {
    let mut body = serde_json::json!({ "entries": entries });
    if let Some(found) = found {
        body["candidateFindings"] = found.into();
    }
    body
}

impl State {
    fn raise_found(&mut self, count: u32) {
        if self.found.is_some_and(|before| before >= count) {
            return;
        }
        self.found = Some(count);
        self.found_changed = true;
    }

    fn record(&mut self, phase: Option<&str>, label: Label) {
        let now = now_iso();
        let phase = phase.map(str::to_string);
        if let Some(&at) = self.last_of.get(&phase) {
            let last = &mut self.entries[at];
            if last.label == label && !matches!(label, Label::PhaseStarted | Label::PhaseEnded) {
                last.count += 1;
                last.ended_at = now;
                self.changed.insert(at);
                return;
            }
        }
        if self.entries.len() >= ENTRIES_MAX {
            return;
        }
        self.entries.push(Entry {
            id: uuid::Uuid::now_v7().to_string(),
            label,
            phase: phase.clone(),
            started_at: now.clone(),
            ended_at: now,
            count: 1,
        });
        let at = self.entries.len() - 1;
        self.last_of.insert(phase, at);
        self.changed.insert(at);
    }
}

#[derive(Clone)]
pub struct TraceSink {
    state: Arc<Mutex<State>>,
    token: String,
    scan_id: String,
}

tokio::task_local! {
    static SINK: TraceSink;
}

impl TraceSink {
    pub fn new(token: &str, scan_id: &str) -> TraceSink {
        TraceSink { state: Arc::default(), token: token.to_string(), scan_id: scan_id.to_string() }
    }

    fn with_state<T>(&self, change: impl FnOnce(&mut State) -> T) -> T {
        change(&mut self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner()))
    }

    async fn flush(&self) {
        let mut guard = Unsent { sink: self, places: self.with_state(|state| std::mem::take(&mut state.changed).into_iter().collect()) };
        let mut found = self.with_state(|state| std::mem::take(&mut state.found_changed).then_some(state.found).flatten());
        while !guard.places.is_empty() || found.is_some() {
            let take = guard.places.len().min(BATCH_MAX);
            let batch: Vec<Entry> =
                self.with_state(|state| guard.places[..take].iter().filter_map(|at| state.entries.get(*at).cloned()).collect());
            let _ = client()
                .post(format!("{}/runners/jobs/{}/trace", engine_url(), self.scan_id))
                .bearer_auth(&self.token)
                .timeout(UPLOAD_TIMEOUT)
                .json(&batch_body(&batch, found.take()))
                .send()
                .await;
            guard.places.drain(..take);
        }
    }
}

struct Unsent<'a> {
    sink: &'a TraceSink,
    places: Vec<usize>,
}

impl Drop for Unsent<'_> {
    fn drop(&mut self) {
        let places = std::mem::take(&mut self.places);
        self.sink.with_state(|state| state.changed.extend(places));
    }
}

pub fn report_found(count: usize) {
    let _ = SINK.try_with(|sink| sink.with_state(|state| state.raise_found(u32::try_from(count).unwrap_or(u32::MAX))));
}

pub async fn scope<F: std::future::Future>(sink: TraceSink, work: F) -> F::Output {
    SINK.scope(sink, work).await
}

pub struct Follow {
    stop: Arc<Notify>,
    task: JoinHandle<()>,
}

fn known(phase: Option<&str>) -> Option<String> {
    phase.filter(|name| ["recon", "hunt", "check", "report"].contains(name)).map(str::to_string)
}

pub fn follow(phase: Option<&str>, log: Option<(&Path, Classify)>) -> Option<Follow> {
    let sink = SINK.try_with(Clone::clone).ok()?;
    let phase = known(phase);
    if phase.is_some() {
        sink.with_state(|state| state.record(phase.as_deref(), Label::PhaseStarted));
    }
    let stop = Arc::new(Notify::new());
    let log = log.map(|(path, classify)| (path.to_path_buf(), classify));
    let task = tokio::spawn(read_loop(sink, log, phase, true, stop.clone()));
    Some(Follow { stop, task })
}

pub fn follow_within(phase: &str, log: &Path, classify: Classify) -> Option<Follow> {
    let sink = SINK.try_with(Clone::clone).ok()?;
    let stop = Arc::new(Notify::new());
    let task = tokio::spawn(read_loop(sink, Some((log.to_path_buf(), classify)), known(Some(phase)), false, stop.clone()));
    Some(Follow { stop, task })
}

impl Follow {
    pub async fn finish(self) {
        self.stop.notify_one();
        let mut task = self.task;
        if timeout(FINISH_TIMEOUT, &mut task).await.is_err() {
            task.abort();
        }
    }
}

async fn read_loop(sink: TraceSink, log: Option<(PathBuf, Classify)>, phase: Option<String>, marked: bool, stop: Arc<Notify>) {
    let mut offset = 0u64;
    let mut pending: Vec<u8> = Vec::new();
    loop {
        let stopped = tokio::select! {
            _ = sleep(SEND_EVERY) => false,
            _ = stop.notified() => true,
        };
        read_new(&log, &mut offset, &mut pending, stopped, phase.as_deref(), &sink);
        if stopped {
            if marked && phase.is_some() {
                sink.with_state(|state| state.record(phase.as_deref(), Label::PhaseEnded));
            }
            sink.flush().await;
            return;
        }
        tokio::select! {
            () = sink.flush() => {}
            () = stop.notified() => {
                read_new(&log, &mut offset, &mut pending, true, phase.as_deref(), &sink);
                if marked && phase.is_some() {
                    sink.with_state(|state| state.record(phase.as_deref(), Label::PhaseEnded));
                }
                sink.flush().await;
                return;
            }
        }
    }
}

fn read_new(log: &Option<(PathBuf, Classify)>, offset: &mut u64, pending: &mut Vec<u8>, last: bool, phase: Option<&str>, sink: &TraceSink) {
    let Some((log, classify)) = log else {
        return;
    };
    let Ok(mut file) = std::fs::File::open(log) else {
        return;
    };
    if file.seek(SeekFrom::Start(*offset)).is_err() {
        return;
    }
    let mut fresh = Vec::new();
    if file.read_to_end(&mut fresh).is_err() {
        return;
    }
    *offset += fresh.len() as u64;
    pending.extend(fresh);
    let mut lines: Vec<Vec<u8>> = pending.split(|byte| *byte == b'\n').map(<[u8]>::to_vec).collect();
    *pending = if last { Vec::new() } else { lines.pop().unwrap_or_default() };
    sink.with_state(|state| {
        for line in &lines {
            for label in classify(&String::from_utf8_lossy(line)) {
                state.record(phase, label);
            }
        }
    });
}

pub fn now_iso() -> String {
    iso_of(SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default())
}

pub fn iso_of(since: Duration) -> String {
    let (days, rest) = ((since.as_secs() / 86_400) as i64, since.as_secs() % 86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z", rest / 3600, rest % 3600 / 60, rest % 60, since.subsec_millis())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identical_labels_in_a_row_merge_into_one_entry_that_grows() {
        let mut state = State::default();
        for label in [Label::ReadingFiles, Label::ReadingFiles, Label::Searching, Label::ReadingFiles] {
            state.record(None, label);
        }

        let counts: Vec<(Label, u32)> = state.entries.iter().map(|e| (e.label, e.count)).collect();
        assert_eq!(counts, [(Label::ReadingFiles, 2), (Label::Searching, 1), (Label::ReadingFiles, 1)]);
    }

    #[test]
    fn runs_of_two_phases_writing_in_turn_keep_their_own_phase_and_merge_per_phase() {
        let mut state = State::default();
        for (phase, label) in [
            ("hunt", Label::ReadingFiles),
            ("check", Label::Reasoning),
            ("hunt", Label::ReadingFiles),
            ("check", Label::Reasoning),
            ("hunt", Label::Searching),
        ] {
            state.record(Some(phase), label);
        }

        let seen: Vec<(Option<&str>, Label, u32)> = state.entries.iter().map(|e| (e.phase.as_deref(), e.label, e.count)).collect();
        assert_eq!(
            seen,
            [(Some("hunt"), Label::ReadingFiles, 2), (Some("check"), Label::Reasoning, 2), (Some("hunt"), Label::Searching, 1)]
        );
    }

    #[test]
    fn the_found_count_never_goes_down() {
        let mut state = State::default();
        for count in [2, 5, 3] {
            state.raise_found(count);
        }

        assert_eq!(state.found, Some(5));
    }

    #[test]
    fn a_zero_count_is_sent_and_a_count_never_reported_is_left_out() {
        assert_eq!(batch_body(&[], Some(0))["candidateFindings"], 0);
        assert!(batch_body(&[], None).get("candidateFindings").is_none());
    }

    #[test]
    fn the_time_reads_as_iso_8601() {
        let now = now_iso();
        assert!(now.len() == 24 && now.ends_with('Z') && now.as_bytes()[10] == b'T', "{now}");
    }
}
