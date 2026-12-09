#![cfg(unix)]

use serde_json::{json, Value};
use std::io::Write;
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};
use tungstenite::handshake::server::{Request, Response};
use tungstenite::{Message, WebSocket};

const TOKEN: &str = "chef_0123abcd";
const SESSION: &str = "0198f0a2-7c1e-4b57-9a43-2f6d1c9e5b10";
const JOB: &str = include_str!("../../../../packages/contracts/fixtures/chef-helper/job.json");

struct Mac {
    root: PathBuf,
    checkout: PathBuf,
}

impl Mac {
    fn new() -> Mac {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!("elise-chef-test-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst)));
        let _ = std::fs::remove_dir_all(&root);
        for folder in ["bin", "record", "home", "code/thing/.git", "code/notes"] {
            std::fs::create_dir_all(root.join(folder)).unwrap();
        }
        let root = root.canonicalize().unwrap();
        let config = "[core]\n\tbare = false\n[remote \"origin\"]\n\turl = https://someone:secret-pass@github.com/owner/thing.git\n";
        std::fs::write(root.join("code/thing/.git/config"), config).unwrap();
        std::fs::copy(env!("CARGO_BIN_EXE_elise-stub-tool"), root.join("bin/claude")).unwrap();
        let checkout = root.join("code/thing");
        Mac { root, checkout }
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_elise"));
        command
            .args(args)
            .env_remove("ELISE_CHEF_TOKEN")
            .env("ELISE_RUNNER_HOME", self.root.join("home"))
            .env("PATH", format!("{}:/usr/bin:/bin", self.root.join("bin").display()))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        command
    }

    fn run(&self, args: &[&str], stdin: &str) -> Output {
        let mut child = self.command(args).spawn().unwrap();
        let _ = child.stdin.take().unwrap().write_all(stdin.as_bytes());
        child.wait_with_output().unwrap()
    }

    fn login(&self, chef: &Chef) {
        let code = self.root.join("code");
        let mut child = self.command(&["chef", "login", "--url", &chef.url, "--dir", code.to_str().unwrap()]).spawn().unwrap();
        child.stdin.take().unwrap().write_all(format!("{TOKEN}\n").as_bytes()).unwrap();
        drop(chef.accept());
        let output = child.wait_with_output().unwrap();
        assert!(output.status.success(), "login failed: {}", String::from_utf8_lossy(&output.stderr));
    }

    fn start_helper(&self) -> Helper {
        Helper(self.command(&["chef", "run"]).spawn().unwrap())
    }

    fn claude_runs(&self) -> Vec<Value> {
        let text = std::fs::read_to_string(self.root.join("record/chef-claude.jsonl")).unwrap_or_default();
        text.lines().filter_map(|line| serde_json::from_str(line).ok()).collect()
    }

    fn wait_for_claude(&self, count: usize) -> Vec<Value> {
        let deadline = Instant::now() + Duration::from_secs(20);
        while self.claude_runs().len() < count {
            assert!(Instant::now() < deadline, "claude was started {} times, not {count}", self.claude_runs().len());
            std::thread::sleep(Duration::from_millis(20));
        }
        self.claude_runs()
    }

    fn job(&self, resume: bool) -> Value {
        let mut job: Value = serde_json::from_str(JOB).unwrap();
        job["path"] = json!(self.checkout.to_str().unwrap());
        job["resume"] = json!(resume);
        job
    }
}

impl Drop for Mac {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

struct Helper(Child);

impl Drop for Helper {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

struct Chef {
    listener: TcpListener,
    url: String,
}

struct Line {
    socket: WebSocket<TcpStream>,
    path: String,
    authorization: String,
}

impl Chef {
    fn start() -> Chef {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        Chef { listener, url }
    }

    fn accept(&self) -> Line {
        let deadline = Instant::now() + Duration::from_secs(20);
        let stream = loop {
            match self.listener.accept() {
                Ok((stream, _)) => break stream,
                Err(_) => assert!(Instant::now() < deadline, "the helper never opened a line"),
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        stream.set_nonblocking(false).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
        let (mut path, mut authorization) = (String::new(), String::new());
        #[allow(clippy::result_large_err)]
        let socket = tungstenite::accept_hdr(stream, |request: &Request, response: Response| {
            path = request.uri().to_string();
            authorization = request.headers().get("authorization").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
            Ok(response)
        })
        .unwrap();
        Line { socket, path, authorization }
    }
}

impl Line {
    fn read(&mut self) -> Value {
        loop {
            match self.socket.read().expect("the helper sends a message") {
                Message::Text(text) if text.as_str() != "ping" => return serde_json::from_str(text.as_str()).unwrap(),
                _ => {}
            }
        }
    }

    fn send(&mut self, job: &Value) {
        self.socket.send(Message::text(job.to_string())).unwrap();
    }
}

fn args_of(run: &Value) -> Vec<&str> {
    run["args"].as_array().unwrap().iter().map(|arg| arg.as_str().unwrap()).collect()
}

fn value_after<'a>(args: &[&'a str], flag: &str) -> Option<&'a str> {
    args.iter().position(|arg| *arg == flag).and_then(|at| args.get(at + 1).copied())
}

#[test]
fn a_job_starts_claude_in_the_checkout_and_each_round_continues_that_session() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);
    let _helper = mac.start_helper();
    let mut line = chef.accept();
    assert!(line.path.starts_with("/helper/line?helper="), "{}", line.path);
    assert_eq!(line.authorization, format!("Bearer {TOKEN}"));
    assert_eq!(
        line.read(),
        json!({ "type": "checkouts", "running": [], "checkouts": [
            { "path": mac.checkout.to_str().unwrap(), "remote": "https://github.com/owner/thing.git" }
        ] })
    );

    line.send(&mac.job(false));
    mac.wait_for_claude(1);
    line.send(&mac.job(true));
    let runs = mac.wait_for_claude(2);

    for run in &runs {
        assert_eq!(run["cwd"], mac.checkout.to_str().unwrap());
        assert_eq!(run["token"], TOKEN);
        let args = args_of(run);
        assert!(!args.iter().any(|arg| arg.contains(TOKEN)), "the token is on the command line");
        assert!(args.contains(&"--restricted") && args.contains(&"--strict-mcp-config"));
        assert!(!args.iter().any(|arg| arg.contains("dangerously") || arg.contains("bypass")));
        assert_eq!(value_after(&args, "--tools"), Some("Read,Glob,Grep,Write,Edit"));
        assert_eq!(value_after(&args, "--allowedTools"), Some("mcp__chef"));
        assert_eq!(value_after(&args, "--permission-mode"), Some("dontAsk"));
        let settings: Value = serde_json::from_str(value_after(&args, "--settings").unwrap()).unwrap();
        let inside = |path: &str| format!("Edit(/{}/{path})", mac.checkout.display());
        assert_eq!(
            settings["permissions"]["allow"],
            json!([
                inside("docs/adr/[0-9][0-9][0-9][0-9]-*.md"),
                inside("GLOSSARY-MAP.md"),
                inside("GLOSSARY.md"),
                inside("apps/billing/GLOSSARY.md")
            ])
        );
        let deny = settings["permissions"]["deny"].as_array().unwrap();
        assert!(deny.contains(&json!("Read(**/.env)")) && deny.contains(&json!("Edit(**/CLAUDE.md)")));
        assert!(deny.contains(&json!(inside("docs/adr/[0-9][0-9][0-9][0-9]-*.md/*"))));
        assert!(value_after(&args, "--mcp-config").unwrap().contains(&format!("{}/mcp", chef.url)));
        assert!(run["stdin"].as_str().unwrap().starts_with("Ask one Round.\n\nChef Session"));
    }
    assert_eq!(value_after(&args_of(&runs[0]), "--session-id"), Some(SESSION));
    assert!(!args_of(&runs[0]).contains(&"--resume"));
    assert_eq!(value_after(&args_of(&runs[1]), "--resume"), Some(SESSION));
    assert!(!args_of(&runs[1]).contains(&"--session-id"));
}

#[test]
fn a_glossary_path_from_chef_that_could_widen_the_write_rules_is_left_out() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);
    let _helper = mac.start_helper();
    let mut line = chef.accept();
    line.read();
    let mut job = mac.job(false);
    job["glossaries"] =
        json!(["**/GLOSSARY.md", "../GLOSSARY.md", "/etc/GLOSSARY.md", ".claude/GLOSSARY.md", "a/CLAUDE.md", "a),Edit(**/GLOSSARY.md"]);

    line.send(&job);

    let runs = mac.wait_for_claude(1);
    let settings: Value = serde_json::from_str(value_after(&args_of(&runs[0]), "--settings").unwrap()).unwrap();
    assert_eq!(settings["permissions"]["allow"].as_array().unwrap().len(), 3);
}

#[test]
fn a_claude_that_ends_is_reported_to_chef() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);
    let _helper = mac.start_helper();
    let mut line = chef.accept();
    assert_eq!(line.read()["running"], json!([]));

    line.send(&mac.job(false));

    assert_eq!(line.read(), json!({ "type": "job_done", "sessionId": SESSION }));
}

#[test]
fn the_line_is_opened_again_after_it_drops() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);
    let _helper = mac.start_helper();
    let mut first = chef.accept();
    first.read();
    drop(first);

    let mut second = chef.accept();
    assert_eq!(second.read()["type"], "checkouts");
    second.send(&mac.job(false));
    mac.wait_for_claude(1);
}

#[test]
fn without_a_chef_token_it_opens_no_line_and_runs_nothing() {
    let mac = Mac::new();
    for command in [["chef", "run"], ["chef", "install"]] {
        let output = mac.run(&command, "");
        assert_eq!(output.status.code(), Some(3), "{command:?}: {}", String::from_utf8_lossy(&output.stderr));
        assert!(String::from_utf8_lossy(&output.stderr).contains("elise chef login"));
    }
    assert!(!mac.root.join("home/LaunchAgents").exists());
    assert!(mac.claude_runs().is_empty());
}

#[test]
fn a_job_for_something_it_did_not_report_runs_nothing() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);
    let _helper = mac.start_helper();
    let mut line = chef.accept();
    line.read();

    let elsewhere = mac.root.join("code/notes");
    let inside = format!("{}/..", mac.checkout.display());
    for (field, value) in
        [("path", elsewhere.to_str().unwrap()), ("path", inside.as_str()), ("sessionId", "--dangerously-skip-permissions")]
    {
        let mut job = mac.job(false);
        job[field] = json!(value);
        line.send(&job);
        assert_eq!(line.read()["type"], "job_failed", "{field} {value}");
    }
    assert!(mac.claude_runs().is_empty());
}

#[test]
fn a_claude_that_fails_is_reported_to_chef() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);
    let _helper = mac.start_helper();
    let mut line = chef.accept();
    line.read();

    let mut job = mac.job(false);
    job["message"] = json!("FAIL");
    line.send(&job);

    let reply = line.read();
    assert_eq!(reply["type"], "job_failed");
    assert_eq!(reply["sessionId"], SESSION);
    assert!(reply["message"].as_str().unwrap().contains("the stub was told to fail"), "{reply}");
}

#[test]
fn login_refuses_to_send_the_token_over_plain_http() {
    let mac = Mac::new();
    let output = mac.run(&["chef", "login", "--url", "http://chef.example.com"], TOKEN);
    assert_eq!(output.status.code(), Some(2));
    assert!(!mac.root.join("home/chef-token").exists());
}

#[test]
fn install_writes_a_launch_agent_that_runs_the_helper() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);

    let output = mac.run(&["chef", "install"], "");

    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    let plist = std::fs::read_to_string(mac.root.join("home/LaunchAgents/com.eliselab.chef.plist")).unwrap();
    assert!(plist.contains("<string>chef</string>\n    <string>run</string>"), "{plist}");
    assert!(plist.contains("<key>KeepAlive</key>\n  <true/>") && plist.contains("<key>RunAtLoad</key>\n  <true/>"));
    assert!(!plist.contains(TOKEN));
}

#[test]
fn chef_is_in_no_help_text() {
    let mac = Mac::new();
    for args in [vec!["--help"], vec!["commands"], vec!["commands", "--json"], vec!["completions", "zsh"]] {
        let output = mac.run(&args, "");
        assert!(output.status.success(), "{args:?}");
        assert!(!String::from_utf8_lossy(&output.stdout).to_lowercase().contains("chef"), "{args:?} names it");
    }
}
