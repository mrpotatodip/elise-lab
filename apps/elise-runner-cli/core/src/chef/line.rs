use super::checkouts::has_no_pattern_characters;
use super::claude::{self, Job};
use super::{docs, find_checkouts, Checkout, Settings, CHEF_PROTOCOL};
use crate::scan::{Stop, Stopper};
use futures_util::{SinkExt, StreamExt};
use reqwest::Url;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::net::TcpStream;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::sync::{Mutex, Semaphore};
use tokio::time::{interval, sleep, timeout, Instant};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::AUTHORIZATION;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::{Error, Message};
use tokio_tungstenite::{connect_async_with_config, MaybeTlsStream, WebSocketStream};

const CONNECT_LIMIT: Duration = Duration::from_secs(30);
const PING_EVERY: Duration = Duration::from_secs(20);
const SILENT_LIMIT: Duration = Duration::from_secs(60);
const RESCAN_EVERY: Duration = Duration::from_secs(5 * 60);
const FIRST_RETRY: Duration = Duration::from_secs(1);
const LAST_RETRY: Duration = Duration::from_secs(30);
const REFUSED_RETRY: Duration = Duration::from_secs(60);
const STEADY_AFTER: Duration = Duration::from_secs(60);
const MESSAGE_MAX: usize = 1024 * 1024;
const CLAUDES_AT_ONCE: usize = 2;
const JOBS_PER_SESSION: usize = 3;
const CHILDREN_STOP_LIMIT: Duration = Duration::from_secs(5);

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

pub struct Helper {
    pub settings: Settings,
    pub token: String,
    pub name: String,
    pub claude: PathBuf,
    pub log: fn(&str),
}

struct Backoff {
    failures: u32,
}

impl Backoff {
    fn steady(&mut self, up_for: Duration) {
        if up_for >= STEADY_AFTER {
            self.failures = 0;
        }
    }

    fn next(&mut self, refused: bool) -> Duration {
        let doubled = FIRST_RETRY.saturating_mul(2u32.saturating_pow(self.failures));
        self.failures = (self.failures + 1).min(16);
        if refused {
            REFUSED_RETRY
        } else {
            doubled.min(LAST_RETRY)
        }
    }
}

fn jittered(wait: Duration, unit: f64) -> Duration {
    wait.mul_f64(1.0 + 0.25 * unit.clamp(0.0, 1.0))
}

fn unit() -> f64 {
    f64::from(SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.subsec_nanos())) / 1e9
}

#[derive(Debug)]
pub enum LineRefused {
    Token,
    Unreachable(String),
}

async fn open(settings: &Settings, token: &str, name: &str) -> Result<Socket, LineRefused> {
    let unreachable = |error: String| LineRefused::Unreachable(error);
    let mut url = Url::parse(&settings.url).and_then(|url| url.join("/helper/line")).map_err(|error| unreachable(error.to_string()))?;
    let scheme = if url.scheme() == "https" { "wss" } else { "ws" };
    url.set_scheme(scheme).map_err(|()| unreachable("not a web address".to_string()))?;
    url.query_pairs_mut().append_pair("helper", &settings.helper_id).append_pair("name", name);
    let mut request = url.as_str().into_client_request().map_err(|error| unreachable(error.to_string()))?;
    let bearer = format!("Bearer {token}").parse().map_err(|_| LineRefused::Token)?;
    request.headers_mut().insert(AUTHORIZATION, bearer);
    let limits = WebSocketConfig::default().max_message_size(Some(MESSAGE_MAX)).max_frame_size(Some(MESSAGE_MAX));
    match timeout(CONNECT_LIMIT, connect_async_with_config(request, Some(limits), false)).await {
        Ok(Ok((socket, _))) => Ok(socket),
        Ok(Err(Error::Http(response))) if response.status().as_u16() == 401 => Err(LineRefused::Token),
        Ok(Err(error)) => Err(unreachable(error.to_string())),
        Err(_) => Err(unreachable("it did not answer".to_string())),
    }
}

pub async fn check_line(settings: &Settings, token: &str, name: &str) -> Result<(), LineRefused> {
    let mut socket = open(settings, token, name).await?;
    let _ = socket.close(None).await;
    Ok(())
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Incoming {
    Job(Job),
    Import(Import),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Import {
    session_id: String,
    path: String,
}

struct Jobs {
    claude: PathBuf,
    url: String,
    token: String,
    reported: HashSet<String>,
    sessions: Arc<StdMutex<HashMap<String, Waiting>>>,
    capacity: Arc<Semaphore>,
    replies: UnboundedSender<String>,
    log: fn(&str),
    stop: Stop,
}

#[derive(Default)]
struct Waiting {
    turn: Arc<Mutex<()>>,
    jobs: usize,
}

type Sessions = Arc<StdMutex<HashMap<String, Waiting>>>;

fn failed(session_id: &str, message: &str) -> String {
    json!({ "type": "job_failed", "sessionId": session_id, "message": message }).to_string()
}

fn lock(sessions: &Sessions) -> std::sync::MutexGuard<'_, HashMap<String, Waiting>> {
    sessions.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn leave(sessions: &Sessions, session_id: &str) {
    let mut sessions = lock(sessions);
    if let Some(waiting) = sessions.get_mut(session_id) {
        waiting.jobs = waiting.jobs.saturating_sub(1);
        if waiting.jobs == 0 {
            sessions.remove(session_id);
        }
    }
}

struct Queued {
    sessions: Sessions,
    session_id: String,
}

impl Drop for Queued {
    fn drop(&mut self) {
        leave(&self.sessions, &self.session_id);
    }
}

impl Jobs {
    fn running(&self) -> Vec<String> {
        lock(&self.sessions).keys().cloned().collect()
    }

    fn enter(&self, session_id: &str) -> Result<Arc<Mutex<()>>, &'static str> {
        let mut sessions = lock(&self.sessions);
        let waiting = sessions.entry(session_id.to_string()).or_default();
        if waiting.jobs >= JOBS_PER_SESSION {
            return Err("This Session already has jobs waiting for Claude Code, so this one was not queued");
        }
        waiting.jobs += 1;
        Ok(waiting.turn.clone())
    }

    fn refusal(&self, session_id: &str, path: &str) -> Option<&'static str> {
        let canonical = uuid::Uuid::parse_str(session_id).is_ok_and(|id| id.to_string() == session_id);
        if !canonical {
            return Some("The job's Session id is not an id");
        }
        if !has_no_pattern_characters(path) {
            return Some("The folder's path has characters that Claude Code's permission rules read as patterns");
        }
        (!self.reported.contains(path)).then_some("This agent did not report that folder as a Codebase")
    }

    fn import(&self, Import { session_id, path }: Import) {
        let refused = self.refusal(&session_id, &path);
        let (replies, log) = (self.replies.clone(), self.log);
        tokio::spawn(async move {
            let read = match refused {
                Some(why) => Err(why.to_string()),
                None => {
                    let folder = PathBuf::from(&path);
                    let read = tokio::task::spawn_blocking(move || docs::read_docs(Path::new(&folder))).await;
                    read.unwrap_or_else(|_| Err("The docs could not be read".to_string()))
                }
            };
            let reply = match read {
                Ok(files) => {
                    log(&format!("sending {} docs of {path}", files.len()));
                    json!({ "type": "import_files", "sessionId": session_id, "files": files })
                }
                Err(why) => {
                    log(&format!("nothing was Imported. {why}"));
                    json!({ "type": "import_failed", "sessionId": session_id, "message": why })
                }
            };
            let _ = replies.send(reply.to_string());
        });
    }

    fn unreadable(&self, text: &str) {
        let Ok(value) = serde_json::from_str::<Value>(text) else { return };
        let Some(session_id) = value["sessionId"].as_str() else { return };
        let reply = match value["type"].as_str() {
            Some("job") => failed(session_id, "The job could not be read by this agent"),
            Some("import") => {
                json!({ "type": "import_failed", "sessionId": session_id, "message": "The Import could not be read by this agent" })
                    .to_string()
            }
            _ => return,
        };
        (self.log)("a message from Chef could not be read");
        let _ = self.replies.send(reply);
    }

    fn take(&mut self, text: &str) {
        let job = match serde_json::from_str(text) {
            Ok(Incoming::Job(job)) => job,
            Ok(Incoming::Import(import)) => return self.import(import),
            Err(_) => return self.unreadable(text),
        };
        if let Some(why) = self.refusal(&job.session_id, &job.path) {
            (self.log)(&format!("a job was refused. {why}"));
            let _ = self.replies.send(failed(&job.session_id, why));
            return;
        }
        let turn = match self.enter(&job.session_id) {
            Ok(turn) => turn,
            Err(why) => {
                (self.log)(&format!("a job was refused. {why}"));
                let _ = self.replies.send(failed(&job.session_id, why));
                return;
            }
        };
        let (claude, url, token, replies) = (self.claude.clone(), self.url.clone(), self.token.clone(), self.replies.clone());
        let (sessions, capacity, log, stop) = (self.sessions.clone(), self.capacity.clone(), self.log, self.stop.clone());
        tokio::spawn(async move {
            let _queued = Queued { sessions, session_id: job.session_id.clone() };
            let _turn = turn.lock().await;
            let _slot = capacity.acquire_owned().await;
            log(&format!("Claude Code starts in {} for Session {}", job.path, job.session_id));
            match claude::run(&claude, &url, &token, &job, &stop).await {
                Ok(()) => {
                    log(&format!("Claude Code is done for Session {}", job.session_id));
                    let _ = replies.send(json!({ "type": "job_done", "sessionId": job.session_id }).to_string());
                }
                Err(why) => {
                    log(&why);
                    let _ = replies.send(failed(&job.session_id, &why));
                }
            }
        });
    }
}

async fn serve(socket: Socket, helper: &Helper, jobs: &mut Jobs, replies: &mut UnboundedReceiver<String>) {
    let (mut sink, mut stream) = socket.split();
    let hello = json!({ "type": "hello", "protocol": CHEF_PROTOCOL });
    if sink.send(Message::text(hello.to_string())).await.is_err() {
        return;
    }
    let mut rescan = interval(RESCAN_EVERY);
    let mut ping = interval(PING_EVERY);
    let mut heard = Instant::now();
    let mut opening = true;
    let (found, mut checked) = unbounded_channel::<Vec<Checkout>>();
    loop {
        let outgoing = tokio::select! {
            biased;
            _ = rescan.tick() => {
                let dirs = helper.settings.dirs.clone();
                let found = found.clone();
                tokio::spawn(async move {
                    let checkouts = tokio::task::spawn_blocking(move || find_checkouts(&dirs)).await.unwrap_or_default();
                    let _ = found.send(checkouts);
                });
                continue;
            }
            Some(checkouts) = checked.recv() => {
                jobs.reported = checkouts.iter().map(|checkout| checkout.path.clone()).collect();
                let mut report = json!({ "type": "checkouts", "checkouts": checkouts });
                if std::mem::take(&mut opening) {
                    report["running"] = json!(jobs.running());
                }
                Outgoing::Fresh(report.to_string())
            }
            message = stream.next() => match message {
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return,
                Some(Ok(message)) => {
                    heard = Instant::now();
                    if let Message::Text(text) = message {
                        jobs.take(text.as_str());
                    }
                    continue;
                }
            },
            Some(reply) = replies.recv() => Outgoing::Reply(reply),
            _ = ping.tick() => {
                if heard.elapsed() > SILENT_LIMIT {
                    return;
                }
                Outgoing::Fresh("ping".to_string())
            }
        };
        let (text, reply) = match outgoing {
            Outgoing::Fresh(text) => (text, false),
            Outgoing::Reply(text) => (text, true),
        };
        if sink.send(Message::text(text.clone())).await.is_err() {
            if reply {
                let _ = jobs.replies.send(text);
            }
            return;
        }
    }
}

enum Outgoing {
    Fresh(String),
    Reply(String),
}

#[cfg(unix)]
async fn shutdown() {
    use tokio::signal::unix::{signal, SignalKind};
    let Ok(mut terminate) = signal(SignalKind::terminate()) else {
        let _ = tokio::signal::ctrl_c().await;
        return;
    };
    tokio::select! {
        _ = terminate.recv() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
}

#[cfg(not(unix))]
async fn shutdown() {
    let _ = tokio::signal::ctrl_c().await;
}

pub async fn run_helper(helper: Helper) {
    let (stopper, stop) = Stopper::new();
    let (sender, mut replies) = unbounded_channel();
    let mut jobs = Jobs {
        claude: helper.claude.clone(),
        url: helper.settings.url.clone(),
        token: helper.token.clone(),
        reported: HashSet::new(),
        sessions: Arc::default(),
        capacity: Arc::new(Semaphore::new(CLAUDES_AT_ONCE)),
        replies: sender,
        log: helper.log,
        stop,
    };
    let log = helper.log;
    let capacity = jobs.capacity.clone();
    tokio::select! {
        _ = keep_line(&helper, &mut jobs, &mut replies) => {}
        _ = shutdown() => log("stopping: no more jobs are taken and Claude Code is stopped"),
    }
    stopper.stop();
    let _ = timeout(CHILDREN_STOP_LIMIT, capacity.acquire_many(CLAUDES_AT_ONCE as u32)).await;
}

async fn keep_line(helper: &Helper, jobs: &mut Jobs, replies: &mut UnboundedReceiver<String>) {
    let log = helper.log;
    let mut backoff = Backoff { failures: 0 };
    loop {
        let refused = match open(&helper.settings, &helper.token, &helper.name).await {
            Ok(socket) => {
                log(&format!("connected to {}", helper.settings.url));
                let opened = Instant::now();
                serve(socket, helper, jobs, replies).await;
                backoff.steady(opened.elapsed());
                log("the line closed, opening it again");
                false
            }
            Err(LineRefused::Token) => {
                log("Chef refused this token. Make a new one and run `elise chef login`.");
                true
            }
            Err(LineRefused::Unreachable(why)) => {
                log(&format!("cannot reach {}: {why}", helper.settings.url));
                false
            }
        };
        sleep(jittered(backoff.next(refused), unit())).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_double_to_a_ceiling_and_start_over_only_after_a_steady_line() {
        let mut backoff = Backoff { failures: 0 };
        let waits: Vec<u64> = (0..7).map(|_| backoff.next(false).as_secs()).collect();
        assert_eq!(waits, [1, 2, 4, 8, 16, 30, 30]);

        backoff.steady(Duration::from_secs(5));
        assert_eq!(backoff.next(false).as_secs(), 30);

        backoff.steady(STEADY_AFTER);
        assert_eq!(backoff.next(false).as_secs(), 1);
    }

    #[test]
    fn a_refused_token_waits_the_same_long_time_every_time() {
        let mut backoff = Backoff { failures: 0 };
        let waits: Vec<u64> = (0..3).map(|_| backoff.next(true).as_secs()).collect();
        assert_eq!(waits, [60, 60, 60]);
    }

    #[test]
    fn jitter_only_adds_up_to_a_quarter() {
        let wait = Duration::from_secs(8);
        assert_eq!(jittered(wait, 0.0), wait);
        assert_eq!(jittered(wait, 1.0), Duration::from_secs(10));
        assert_eq!(jittered(wait, 7.0), Duration::from_secs(10));
    }
}
