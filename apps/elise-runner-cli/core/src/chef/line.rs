use super::claude::{self, Job};
use super::{docs, find_checkouts, Settings, CHEF_PROTOCOL};
use futures_util::{SinkExt, StreamExt};
use reqwest::Url;
use serde::Deserialize;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpStream;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::sync::Mutex;
use tokio::time::{interval, sleep, timeout, Instant};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::AUTHORIZATION;
use tokio_tungstenite::tungstenite::{Error, Message};
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};

const CONNECT_LIMIT: Duration = Duration::from_secs(30);
const PING_EVERY: Duration = Duration::from_secs(20);
const SILENT_LIMIT: Duration = Duration::from_secs(60);
const RESCAN_EVERY: Duration = Duration::from_secs(5 * 60);
const FIRST_RETRY: Duration = Duration::from_secs(1);
const LAST_RETRY: Duration = Duration::from_secs(30);
const REFUSED_RETRY: Duration = Duration::from_secs(60);

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

pub struct Helper {
    pub settings: Settings,
    pub token: String,
    pub name: String,
    pub claude: PathBuf,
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
    match timeout(CONNECT_LIMIT, connect_async(request)).await {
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
    sessions: HashMap<String, Arc<Mutex<()>>>,
    replies: UnboundedSender<String>,
}

fn failed(session_id: &str, message: &str) -> String {
    json!({ "type": "job_failed", "sessionId": session_id, "message": message }).to_string()
}

impl Jobs {
    fn running(&self) -> Vec<&String> {
        self.sessions.iter().filter(|(_, turn)| Arc::strong_count(turn) > 1).map(|(session_id, _)| session_id).collect()
    }

    fn refusal(&self, session_id: &str, path: &str) -> Option<&'static str> {
        let canonical = uuid::Uuid::parse_str(session_id).is_ok_and(|id| id.to_string() == session_id);
        if !canonical {
            return Some("The job's Session id is not an id");
        }
        (!self.reported.contains(path)).then_some("This agent did not report that folder as a Codebase")
    }

    fn import(&self, Import { session_id, path }: Import) {
        let read = match self.refusal(&session_id, &path) {
            Some(why) => Err(why.to_string()),
            None => docs::read_docs(Path::new(&path)),
        };
        let reply = match read {
            Ok(files) => {
                println!("elise chef: sending {} docs of {path}", files.len());
                json!({ "type": "import_files", "sessionId": session_id, "files": files })
            }
            Err(why) => {
                eprintln!("elise chef: nothing was Imported. {why}");
                json!({ "type": "import_failed", "sessionId": session_id, "message": why })
            }
        };
        let _ = self.replies.send(reply.to_string());
    }

    fn take(&mut self, text: &str) {
        let job = match serde_json::from_str(text) {
            Ok(Incoming::Job(job)) => job,
            Ok(Incoming::Import(import)) => return self.import(import),
            Err(_) => return,
        };
        if let Some(why) = self.refusal(&job.session_id, &job.path) {
            eprintln!("elise chef: a job was refused. {why}");
            let _ = self.replies.send(failed(&job.session_id, why));
            return;
        }
        let turn = self.sessions.entry(job.session_id.clone()).or_default().clone();
        let (claude, url, token, replies) = (self.claude.clone(), self.url.clone(), self.token.clone(), self.replies.clone());
        tokio::spawn(async move {
            let _turn = turn.lock().await;
            println!("elise chef: Claude Code starts in {} for Session {}", job.path, job.session_id);
            match claude::run(&claude, &url, &token, &job).await {
                Ok(()) => {
                    println!("elise chef: Claude Code is done for Session {}", job.session_id);
                    let _ = replies.send(json!({ "type": "job_done", "sessionId": job.session_id }).to_string());
                }
                Err(why) => {
                    eprintln!("elise chef: {why}");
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
    loop {
        let outgoing = tokio::select! {
            biased;
            _ = rescan.tick() => {
                let checkouts = find_checkouts(&helper.settings.dirs);
                jobs.reported = checkouts.iter().map(|checkout| checkout.path.clone()).collect();
                let mut report = json!({ "type": "checkouts", "checkouts": checkouts });
                if std::mem::take(&mut opening) {
                    report["running"] = json!(jobs.running());
                }
                report.to_string()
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
            Some(reply) = replies.recv() => reply,
            _ = ping.tick() => {
                if heard.elapsed() > SILENT_LIMIT {
                    return;
                }
                "ping".to_string()
            }
        };
        if sink.send(Message::text(outgoing.clone())).await.is_err() {
            if outgoing.contains(r#""type":"job_"#) {
                let _ = jobs.replies.send(outgoing);
            }
            return;
        }
    }
}

pub async fn run_helper(helper: Helper) {
    let (sender, mut replies) = unbounded_channel();
    let mut jobs = Jobs {
        claude: helper.claude.clone(),
        url: helper.settings.url.clone(),
        token: helper.token.clone(),
        reported: HashSet::new(),
        sessions: HashMap::new(),
        replies: sender,
    };
    let mut retry = FIRST_RETRY;
    loop {
        match open(&helper.settings, &helper.token, &helper.name).await {
            Ok(socket) => {
                println!("elise chef: connected to {}", helper.settings.url);
                serve(socket, &helper, &mut jobs, &mut replies).await;
                eprintln!("elise chef: the line closed, opening it again");
                retry = FIRST_RETRY;
            }
            Err(LineRefused::Token) => {
                eprintln!("elise chef: Chef refused this token. Make a new one and run `elise chef login`.");
                retry = REFUSED_RETRY;
            }
            Err(LineRefused::Unreachable(why)) => eprintln!("elise chef: cannot reach {}: {why}", helper.settings.url),
        }
        sleep(retry).await;
        retry = (retry * 2).min(LAST_RETRY);
    }
}
