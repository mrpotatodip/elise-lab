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
const HELLO: &str = include_str!("../../../../packages/contracts/fixtures/chef-helper/hello.json");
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

    fn start_helper_with(&self, env: &[(&str, &str)]) -> Helper {
        let mut command = self.command(&["chef", "run"]);
        command.envs(env.iter().copied());
        Helper(command.spawn().unwrap())
    }

    fn job_with(&self, session: &str, message: &str) -> Value {
        let mut job = self.job(false);
        job["sessionId"] = json!(session);
        job["message"] = json!(message);
        job
    }

    fn live_log(&self) -> String {
        std::fs::read_to_string(self.root.join("record/chef-live.log")).unwrap_or_default()
    }

    fn peak_running(&self) -> i32 {
        let (mut now, mut peak) = (0, 0);
        for mark in self.live_log().chars().filter(|mark| matches!(mark, '+' | '-')) {
            now += if mark == '+' { 1 } else { -1 };
            peak = peak.max(now);
        }
        peak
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
    hello: Value,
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
        let mut line = Line { socket, path, authorization, hello: Value::Null };
        if let Ok(Message::Text(text)) = line.socket.read() {
            line.hello = serde_json::from_str(text.as_str()).unwrap();
        }
        line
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
        for secret in ["**/.netrc", "**/.pypirc", "**/.envrc", "**/.aws/**", "**/id_*", "**/*.p12", "**/.git/**", "**/.git-credentials"] {
            assert!(deny.contains(&json!(format!("Read({secret})"))), "{secret} is not denied");
        }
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
fn a_glossary_path_from_chef_that_could_widen_the_write_rules_fails_the_job() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);
    let _helper = mac.start_helper();
    let mut line = chef.accept();
    line.read();
    let paths = [
        "**/GLOSSARY.md",
        "../GLOSSARY.md",
        "/etc/GLOSSARY.md",
        ".claude/GLOSSARY.md",
        "a/CLAUDE.md",
        "a),Edit(**/GLOSSARY.md",
        "a\\b/GLOSSARY.md",
        "a:b/GLOSSARY.md",
        "a\0b/GLOSSARY.md",
    ];
    for path in paths {
        let mut job = mac.job(false);
        job["glossaries"] = json!([path]);
        line.send(&job);
        let reply = line.read();
        assert_eq!(reply["type"], "job_failed", "{path}: {reply}");
    }
    assert!(mac.claude_runs().is_empty());
}

#[test]
fn the_helper_says_hello_with_its_protocol_before_anything_else() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);
    let _helper = mac.start_helper();

    let mut line = chef.accept();

    let fixture: Value = serde_json::from_str(HELLO).unwrap();
    assert_eq!(line.hello, fixture);
    assert_eq!(line.read()["type"], "checkouts");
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
    let globbed = format!("{}/we[ird]", mac.root.join("code").display());
    let wild_session = "0198f0a2-7c1e-4b57-9a43-2f6d1c9e5b*";
    for (field, value) in [
        ("path", elsewhere.to_str().unwrap()),
        ("path", inside.as_str()),
        ("path", globbed.as_str()),
        ("sessionId", "--dangerously-skip-permissions"),
        ("sessionId", wild_session),
    ] {
        let mut job = mac.job(false);
        job[field] = json!(value);
        line.send(&job);
        assert_eq!(line.read()["type"], "job_failed", "{field} {value}");
    }
    assert!(mac.claude_runs().is_empty());
}

const IMPORT: &str = include_str!("../../../../packages/contracts/fixtures/chef-helper/import.json");
const IMPORT_CHECKOUT: &str = include_str!("../../../../packages/contracts/fixtures/chef-import/checkout.json");

fn adr(name: &str) -> String {
    format!("docs/adr/{name}")
}

fn asked_to_import(mac: &Mac, change: impl Fn(&Mac)) -> Value {
    let chef = Chef::start();
    let fixture: Value = serde_json::from_str(IMPORT_CHECKOUT).unwrap();
    let adrs = fixture["adrs"].as_object().unwrap().iter().map(|(name, content)| (adr(name), content));
    let others = fixture["files"].as_object().unwrap().iter().map(|(path, content)| (path.clone(), content));
    for (path, content) in adrs.chain(others) {
        let file = mac.checkout.join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, content.as_str().unwrap()).unwrap();
    }
    std::fs::write(mac.root.join("outside.md"), "# Secret\n").unwrap();
    change(mac);
    mac.login(&chef);
    let _helper = mac.start_helper();
    let mut line = chef.accept();
    line.read();
    let mut import: Value = serde_json::from_str(IMPORT).unwrap();
    import["path"] = json!(mac.checkout.to_str().unwrap());
    line.send(&import);
    line.read()
}

#[test]
fn an_import_sends_the_files_of_the_shared_fixture_and_starts_no_claude() {
    let mac = Mac::new();

    let reply = asked_to_import(&mac, |_| {});

    let fixture: Value = serde_json::from_str(IMPORT_CHECKOUT).unwrap();
    let names = |key: &str| fixture[key].as_array().unwrap().iter().map(|name| name.as_str().unwrap().to_string()).collect::<Vec<_>>();
    let adrs = names("selectedAdrs").into_iter().map(|name| json!({ "path": adr(&name), "content": fixture["adrs"][&name] }));
    let others = names("selectedFiles").into_iter().map(|path| json!({ "path": path, "content": fixture["files"][&path] }));
    let selected: Vec<Value> = adrs.chain(others).collect();
    assert_eq!(reply, json!({ "type": "import_files", "sessionId": SESSION, "files": selected }));
    assert!(mac.claude_runs().is_empty());
}

#[test]
fn an_import_sends_nothing_when_a_file_leads_outside_the_checkout_or_is_too_large() {
    type Change = fn(&Mac);
    let cases: [(Change, &str); 4] = [
        (
            |mac| std::os::unix::fs::symlink(mac.root.join("outside.md"), mac.checkout.join(adr("0009-leak.md"))).unwrap(),
            "0009-leak.md leads outside",
        ),
        (
            |mac| {
                let map = "# Glossary Map\n\n## Contexts\n\n- [Out](./../../outside/GLOSSARY.md)\n";
                std::fs::write(mac.checkout.join("GLOSSARY-MAP.md"), map).unwrap();
                std::fs::create_dir_all(mac.root.join("outside")).unwrap();
                std::fs::write(mac.root.join("outside/GLOSSARY.md"), "# Secret\n").unwrap();
            },
            "outside/GLOSSARY.md is not a glossary path",
        ),
        (
            |mac| {
                std::fs::write(mac.checkout.join(".env"), "SECRET=1\n").unwrap();
                std::os::unix::fs::symlink(mac.checkout.join(".env"), mac.checkout.join(adr("0009-env.md"))).unwrap();
            },
            "0009-env.md leads outside",
        ),
        (
            |mac| std::fs::write(mac.checkout.join(adr("0009-big.md")), "x".repeat(256 * 1024 + 1)).unwrap(),
            "0009-big.md is larger than 256 KB",
        ),
    ];

    for (change, why) in cases {
        let mac = Mac::new();
        let reply = asked_to_import(&mac, change);
        assert_eq!(reply["type"], "import_failed", "{why}: {reply}");
        assert!(reply["message"].as_str().unwrap().contains(why), "{why}: {reply}");
        assert!(!reply.to_string().contains("Secret"));
    }
}

#[test]
fn an_import_of_a_folder_the_helper_did_not_report_reads_nothing() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);
    let _helper = mac.start_helper();
    let mut line = chef.accept();
    line.read();
    let mut import: Value = serde_json::from_str(IMPORT).unwrap();
    import["path"] = json!(mac.root.join("code/notes").to_str().unwrap());

    line.send(&import);

    assert_eq!(line.read()["type"], "import_failed");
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
    assert!(plist.contains("<key>KeepAlive</key>") && plist.contains("<key>RunAtLoad</key>\n  <true/>"));
    assert!(!plist.contains(TOKEN));
}

fn session(n: usize) -> String {
    format!("0198f0a2-7c1e-4b57-9a43-2f6d1c9e5b1{n}")
}

fn started_helper(mac: &Mac, env: &[(&str, &str)]) -> (Chef, Helper, Line) {
    let chef = Chef::start();
    mac.login(&chef);
    let helper = mac.start_helper_with(env);
    let mut line = chef.accept();
    line.read();
    (chef, helper, line)
}

#[test]
fn claude_is_told_to_load_no_settings_files() {
    let mac = Mac::new();
    let (_chef, _helper, mut line) = started_helper(&mac, &[]);

    line.send(&mac.job(false));

    let runs = mac.wait_for_claude(1);
    assert_eq!(value_after(&args_of(&runs[0]), "--setting-sources"), Some(""));
}

#[test]
fn a_claude_without_an_option_chef_needs_stops_the_helper_with_one_message() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);
    std::fs::write(mac.root.join("record/claude-lacks"), "--restricted").unwrap();

    let output = mac.run(&["chef", "run"], "");

    let said = String::from_utf8_lossy(&output.stderr);
    assert_eq!(output.status.code(), Some(1), "{said}");
    assert!(said.contains("--restricted") && said.contains("claude update"), "{said}");
}

#[test]
fn at_most_two_claudes_run_at_once_and_one_session_queues_a_few_jobs() {
    let mac = Mac::new();
    let (_chef, _helper, mut line) = started_helper(&mac, &[]);
    for n in 0..5 {
        line.send(&mac.job_with(&session(n), "SLEEP:600"));
    }
    let done = (0..5).filter(|_| line.read()["type"] == "job_done").count();
    assert_eq!(done, 5);
    assert_eq!(mac.peak_running(), 2);

    for _ in 0..6 {
        line.send(&mac.job_with(&session(9), "SLEEP:300"));
    }
    let replies: Vec<Value> = (0..6).map(|_| line.read()).collect();
    let refused: Vec<&Value> = replies.iter().filter(|reply| reply["type"] == "job_failed").collect();
    assert_eq!(refused.len(), 3, "{replies:?}");
    assert!(refused[0]["message"].as_str().unwrap().contains("waiting"), "{refused:?}");
}

#[test]
fn a_job_over_the_time_limit_is_killed_and_reported() {
    let mac = Mac::new();
    let (_chef, _helper, mut line) = started_helper(&mac, &[("ELISE_CHEF_JOB_LIMIT_MS", "800")]);

    line.send(&mac.job_with(SESSION, "SLEEP:600000"));

    let reply = line.read();
    assert_eq!(reply["type"], "job_failed", "{reply}");
    assert!(reply["message"].as_str().unwrap().contains("stopped"), "{reply}");
    let pid = std::fs::read_to_string(mac.root.join("record/chef-pids.txt")).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    let alive = Command::new("kill").args(["-0", pid.trim()]).stderr(Stdio::null()).status().unwrap().success();
    assert!(!alive, "claude {pid} still runs");
}

#[test]
fn a_claude_that_never_reads_its_input_is_stopped_at_the_time_limit() {
    let mac = Mac::new();
    std::fs::write(mac.root.join("record/chef-noread"), "").unwrap();
    let (_chef, _helper, mut line) = started_helper(&mac, &[("ELISE_CHEF_JOB_LIMIT_MS", "800")]);

    line.send(&mac.job_with(SESSION, &"x".repeat(500_000)));

    let reply = line.read();
    assert_eq!(reply["type"], "job_failed", "{reply}");
}

#[test]
fn a_grandchild_holding_the_pipes_open_does_not_hang_the_job() {
    let mac = Mac::new();
    std::fs::write(mac.root.join("record/chef-grandchild"), "").unwrap();
    let (_chef, _helper, mut line) = started_helper(&mac, &[]);

    line.send(&mac.job(false));

    let reply = line.read();
    assert_eq!(reply["type"], "job_done", "{reply}");
}

#[test]
fn a_claude_that_quits_before_reading_the_job_is_reported_with_what_it_said() {
    let mac = Mac::new();
    std::fs::write(mac.root.join("record/chef-quits"), "").unwrap();
    let (_chef, _helper, mut line) = started_helper(&mac, &[]);

    line.send(&mac.job_with(SESSION, &"x".repeat(500_000)));

    let reply = line.read();
    assert_eq!(reply["type"], "job_failed", "{reply}");
    assert!(reply["message"].as_str().unwrap().contains("the stub quit before it read the job"), "{reply}");
}

#[test]
fn a_job_that_does_not_parse_is_answered_with_job_failed() {
    let mac = Mac::new();
    let (_chef, _helper, mut line) = started_helper(&mac, &[]);

    line.send(&json!({ "type": "job", "sessionId": SESSION, "resume": "yes" }));

    let reply = line.read();
    assert_eq!(reply["type"], "job_failed", "{reply}");
    assert_eq!(reply["sessionId"], SESSION);
    assert!(mac.claude_runs().is_empty());
}

#[test]
fn a_message_over_a_mebibyte_drops_the_line_and_it_opens_again() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);
    let _helper = mac.start_helper();
    let mut first = chef.accept();
    first.read();

    let _ = first.socket.send(Message::text(" ".repeat(2 * 1024 * 1024)));

    let mut second = chef.accept();
    assert_eq!(second.read()["type"], "checkouts");
}

#[test]
fn a_reply_made_while_the_line_is_down_is_sent_on_the_next_line() {
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);
    let _helper = mac.start_helper();
    let mut first = chef.accept();
    first.read();
    first.send(&mac.job_with(SESSION, "SLEEP:1500"));
    mac.wait_for_claude(1);
    drop(first);

    let mut second = chef.accept();

    assert_eq!(second.read()["type"], "checkouts");
    assert_eq!(second.read(), json!({ "type": "job_done", "sessionId": SESSION }));
}

#[test]
fn a_folder_with_glob_characters_in_its_path_is_not_reported_as_a_checkout() {
    let (mac, chef) = (Mac::new(), Chef::start());
    std::fs::create_dir_all(mac.root.join("code/we[ird]/.git")).unwrap();
    mac.login(&chef);
    let _helper = mac.start_helper();

    let mut line = chef.accept();

    let report = line.read();
    let paths: Vec<&str> = report["checkouts"].as_array().unwrap().iter().map(|c| c["path"].as_str().unwrap()).collect();
    assert_eq!(paths, [mac.checkout.to_str().unwrap()]);
}

#[test]
fn an_import_that_is_too_big_has_too_many_files_or_is_not_text_sends_nothing() {
    type Change = fn(&Mac);
    let cases: [(Change, &str); 4] = [
        (
            |mac| {
                for n in 0..4 {
                    std::fs::write(mac.checkout.join(adr(&format!("01{n}0-big.md"))), "y".repeat(200 * 1024)).unwrap();
                }
            },
            "768 KB",
        ),
        (
            |mac| {
                for n in 0..501 {
                    std::fs::write(mac.checkout.join(adr(&format!("{:04}-many.md", 1000 + n))), "z").unwrap();
                }
            },
            "more than 500",
        ),
        (|mac| std::fs::write(mac.checkout.join(adr("0009-binary.md")), [0xff, 0xfe, 0x00]).unwrap(), "not UTF-8"),
        (
            |mac| {
                let map = "# Glossary Map\n\n- [Dep](./node_modules/pkg/GLOSSARY.md)\n";
                std::fs::write(mac.checkout.join("GLOSSARY-MAP.md"), map).unwrap();
                std::fs::create_dir_all(mac.checkout.join("node_modules/pkg")).unwrap();
                std::fs::write(mac.checkout.join("node_modules/pkg/GLOSSARY.md"), "# Dep\n").unwrap();
            },
            "not a glossary",
        ),
    ];

    for (change, why) in cases {
        let mac = Mac::new();
        let reply = asked_to_import(&mac, change);
        assert_eq!(reply["type"], "import_failed", "{why}: {reply}");
        assert!(reply["message"].as_str().unwrap().contains(why), "{why}: {reply}");
    }
}

#[test]
fn an_import_with_dots_in_the_folder_path_reads_nothing() {
    let mac = Mac::new();
    let (_chef, _helper, mut line) = started_helper(&mac, &[]);
    let mut import: Value = serde_json::from_str(IMPORT).unwrap();
    import["path"] = json!(format!("{}/../notes", mac.checkout.display()));

    line.send(&import);

    assert_eq!(line.read()["type"], "import_failed");
}

#[test]
fn the_token_file_is_private_to_the_person() {
    use std::os::unix::fs::PermissionsExt;
    let (mac, chef) = (Mac::new(), Chef::start());

    mac.login(&chef);

    let mode = std::fs::metadata(mac.root.join("home/chef-token")).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
}

#[test]
fn the_launch_agent_gets_only_the_path_and_the_claude_folder_and_waits_between_restarts() {
    use std::os::unix::fs::PermissionsExt;
    let (mac, chef) = (Mac::new(), Chef::start());
    mac.login(&chef);

    let mut command = mac.command(&["chef", "install"]);
    command.env("ANTHROPIC_API_KEY", "sk-secret").env("ELISE_CHEF_TOKEN", "leaky").env("GITHUB_TOKEN", "ghp_secret");
    let output = command.spawn().unwrap().wait_with_output().unwrap();

    assert!(output.status.success());
    let plist = std::fs::read_to_string(mac.root.join("home/LaunchAgents/com.eliselab.chef.plist")).unwrap();
    for secret in ["sk-secret", "leaky", "ghp_secret", "ANTHROPIC_API_KEY", "GITHUB_TOKEN"] {
        assert!(!plist.contains(secret), "{secret} is in the plist");
    }
    assert!(plist.contains("<key>PATH</key>"));
    assert!(plist.contains("<key>ThrottleInterval</key>\n  <integer>60</integer>"), "{plist}");
    assert!(plist.contains("<key>SuccessfulExit</key>\n    <false/>"), "{plist}");
    let log = std::fs::metadata(mac.root.join("home/Logs/elise-chef.log")).unwrap();
    assert_eq!(log.permissions().mode() & 0o777, 0o600);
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
