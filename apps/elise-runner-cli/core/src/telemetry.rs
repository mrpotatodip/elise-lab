use serde_json::{json, Map, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Once};
use std::time::Instant;
use tracing::field::{Field, Visit};
use tracing::span::{Attributes, Id, Record};
use tracing::{Event, Level, Metadata, Subscriber};
use tracing_core::span::Current;

pub const KEEP_SCANS: usize = 10;
const ROOT_SPAN: &str = "scan";
const FILE_PREFIX: &str = "scan-";
const FILE_SUFFIX: &str = ".jsonl";

pub fn log_dir() -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    if let Some(home) = std::env::var_os("ELISE_RUNNER_HOME").filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(home).join("logs"));
    }
    dirs::data_local_dir().filter(|folder| folder.is_absolute()).map(|folder| folder.join("elise-runner").join("logs"))
}

static VERBOSE: AtomicBool = AtomicBool::new(false);
static INSTALL: Once = Once::new();

pub fn set_verbose(verbose: bool) {
    VERBOSE.store(verbose, Ordering::Relaxed);
}

pub fn init() {
    INSTALL.call_once(|| {
        let Some(dir) = log_dir() else { return };
        let max = if VERBOSE.load(Ordering::Relaxed) { Level::DEBUG } else { Level::INFO };
        let _ = tracing::subscriber::set_global_default(FileSpans::new(dir, KEEP_SCANS, max));
    });
}

type Shared = Arc<Mutex<File>>;

struct Open {
    meta: &'static Metadata<'static>,
    parent: Option<u64>,
    fields: Map<String, Value>,
    started: Instant,
    started_at: String,
    refs: usize,
    file: Option<Shared>,
}

pub struct FileSpans {
    dir: PathBuf,
    keep: usize,
    max: Level,
    next: AtomicU64,
    open: Mutex<HashMap<u64, Open>>,
}

thread_local! {
    static ENTERED: RefCell<Vec<u64>> = const { RefCell::new(Vec::new()) };
}

impl FileSpans {
    pub fn new(dir: PathBuf, keep: usize, max: Level) -> FileSpans {
        FileSpans { dir, keep, max, next: AtomicU64::new(1), open: Mutex::new(HashMap::new()) }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<u64, Open>> {
        self.open.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn start_file(&self, scan_id: &str) -> Option<Shared> {
        fs::create_dir_all(&self.dir).ok()?;
        let name = format!("{FILE_PREFIX}{}{FILE_SUFFIX}", safe(scan_id));
        let file = fs::OpenOptions::new().create(true).append(true).open(self.dir.join(name)).ok()?;
        prune(&self.dir, self.keep);
        Some(Arc::new(Mutex::new(file)))
    }
}

fn safe(text: &str) -> String {
    text.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(80).collect()
}

pub fn prune(dir: &Path, keep: usize) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = entries
        .flatten()
        .filter(|entry| {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            name.starts_with(FILE_PREFIX) && name.ends_with(FILE_SUFFIX)
        })
        .filter_map(|entry| Some((entry.metadata().ok()?.modified().ok()?, entry.path())))
        .collect();
    files.sort_by(|a, b| b.cmp(a));
    for (_, path) in files.into_iter().skip(keep) {
        let _ = fs::remove_file(path);
    }
}

#[derive(Default)]
struct Fields(Map<String, Value>);

impl Visit for Fields {
    fn record_f64(&mut self, field: &Field, value: f64) {
        self.0.insert(field.name().to_string(), json!(value));
    }
    fn record_i64(&mut self, field: &Field, value: i64) {
        self.0.insert(field.name().to_string(), json!(value));
    }
    fn record_u64(&mut self, field: &Field, value: u64) {
        self.0.insert(field.name().to_string(), json!(value));
    }
    fn record_bool(&mut self, field: &Field, value: bool) {
        self.0.insert(field.name().to_string(), json!(value));
    }
    fn record_str(&mut self, field: &Field, value: &str) {
        self.0.insert(field.name().to_string(), json!(value));
    }
    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        self.0.insert(field.name().to_string(), json!(format!("{value:?}")));
    }
}

impl Subscriber for FileSpans {
    fn enabled(&self, meta: &Metadata<'_>) -> bool {
        meta.is_span() && meta.target().starts_with("elise_runner") && *meta.level() <= self.max
    }

    fn new_span(&self, attrs: &Attributes<'_>) -> Id {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let parent = if let Some(parent) = attrs.parent() {
            Some(parent.into_u64())
        } else if attrs.is_contextual() {
            ENTERED.with(|stack| stack.borrow().last().copied())
        } else {
            None
        };
        let mut visited = Fields::default();
        attrs.record(&mut visited);
        let mut open = self.lock();
        let inherited = parent.and_then(|parent| open.get(&parent)).and_then(|parent| parent.file.clone());
        let file = match inherited {
            Some(file) => Some(file),
            None if attrs.metadata().name() == ROOT_SPAN => {
                visited.0.get("scan_id").and_then(Value::as_str).and_then(|scan_id| self.start_file(scan_id))
            }
            None => None,
        };
        open.insert(
            id,
            Open {
                meta: attrs.metadata(),
                parent,
                fields: visited.0,
                started: Instant::now(),
                started_at: crate::now_iso(),
                refs: 1,
                file,
            },
        );
        Id::from_u64(id)
    }

    fn record(&self, span: &Id, values: &Record<'_>) {
        let mut visited = Fields::default();
        values.record(&mut visited);
        if let Some(open) = self.lock().get_mut(&span.into_u64()) {
            open.fields.extend(visited.0);
        }
    }

    fn record_follows_from(&self, _span: &Id, _follows: &Id) {}

    fn event(&self, _event: &Event<'_>) {}

    fn enter(&self, span: &Id) {
        ENTERED.with(|stack| stack.borrow_mut().push(span.into_u64()));
    }

    fn exit(&self, span: &Id) {
        ENTERED.with(|stack| {
            let mut stack = stack.borrow_mut();
            if let Some(at) = stack.iter().rposition(|id| *id == span.into_u64()) {
                stack.remove(at);
            }
        });
    }

    fn current_span(&self) -> Current {
        let Some(id) = ENTERED.with(|stack| stack.borrow().last().copied()) else { return Current::none() };
        match self.lock().get(&id) {
            Some(open) => Current::new(Id::from_u64(id), open.meta),
            None => Current::none(),
        }
    }

    fn clone_span(&self, span: &Id) -> Id {
        if let Some(open) = self.lock().get_mut(&span.into_u64()) {
            open.refs += 1;
        }
        span.clone()
    }

    fn try_close(&self, span: Id) -> bool {
        let id = span.into_u64();
        let closed = {
            let mut open = self.lock();
            let Some(entry) = open.get_mut(&id) else { return false };
            entry.refs -= 1;
            if entry.refs > 0 {
                return false;
            }
            open.remove(&id)
        };
        if let Some(Open { meta, parent, fields, started, started_at, file: Some(file), .. }) = closed {
            let line = json!({
                "span": id,
                "parent": parent,
                "name": meta.name(),
                "level": meta.level().as_str(),
                "at": started_at,
                "elapsedMs": started.elapsed().as_millis() as u64,
                "fields": fields,
            });
            let mut file = file.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let _ = writeln!(file, "{line}");
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, SystemTime};

    #[test]
    fn only_the_newest_scan_files_are_kept() {
        let dir = std::env::temp_dir().join(format!("elise-prune-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let now = SystemTime::now();
        for age in 0..5u64 {
            let file = File::create(dir.join(format!("scan-s{age}.jsonl"))).unwrap();
            file.set_modified(now - Duration::from_secs(age * 60)).unwrap();
        }
        File::create(dir.join("notes.txt")).unwrap();

        prune(&dir, 3);

        let mut left: Vec<String> = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        left.sort();
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(left, ["notes.txt", "scan-s0.jsonl", "scan-s1.jsonl", "scan-s2.jsonl"]);
    }
}
