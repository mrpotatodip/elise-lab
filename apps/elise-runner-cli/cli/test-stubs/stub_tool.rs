use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

fn main() {
    let exe = std::env::current_exe().expect("the stub knows its own path");
    let name = exe.file_stem().and_then(|stem| stem.to_str()).unwrap_or_default().to_string();
    let root = exe.parent().and_then(Path::parent).expect("the stub sits in <root>/bin").to_path_buf();
    let args: Vec<String> = std::env::args().skip(1).collect();
    match name.as_str() {
        "git" => git(&root.join("record"), &args),
        "claude" => claude(&root.join("record"), &args),
        "opencode" => opencode(&root.join("record"), &args),
        "node" => {}
        "open" | "xdg-open" => append(&root.join("opened"), args.first().map_or("", String::as_str)),
        other => panic!("no stub for {other}"),
    }
}

const SHORT_LIST: &str = r#"{"entries":[
  {"surface":"src/api.ts#POST /users","boundary":"src/authz.ts#requireOwner","subsystem":"packages/api","paths":["src/api.ts","src/authz.ts/"],"classes":["Access control","Injection"],"lifecycles":["create","delete"]},
  {"surface":"src/upload.ts#POST /upload","boundary":"src/upload.ts#checkType","subsystem":"packages/api","paths":["src/upload.ts"],"classes":["Resource and file handling"]}
]}
"#;

const COVERED_UPDATE: &str = r#"[{"coverage_id":"src%2Fupload.ts%23POST%20%2Fupload::src%2Fupload.ts%23checkType::packages%2Fapi::ATTACK-CLASSES.md%23Resource%20and%20file%20handling","status":"covered","agent_id":"hunter-1","wave":1,"reviewed_paths":["src/upload.ts"],"local_checks":[{"agent_id":"hunter-1","reviewed_paths":["src/upload.ts"],"invariant":"only images are stored","method":"source","result":"the type is checked","artifact":null}]}]
"#;

const UPLOAD_ID: &str =
    "src%2Fupload.ts%23POST%20%2Fupload::src%2Fupload.ts%23checkType::packages%2Fapi::ATTACK-CLASSES.md%23Resource%20and%20file%20handling";

fn reordered_update() -> String {
    format!(
        r#"[{{"coverage_id":"{UPLOAD_ID}","canonical_refs":{{"attack_class":"ATTACK-CLASSES.md#Resource and file handling","subsystem":"packages/api","boundary":"src/upload.ts#checkType","surface":"src/upload.ts#POST /upload"}},"status":"covered","agent_id":"hunter-1","wave":1,"reviewed_paths":["src/upload.ts"],"local_checks":[{{"agent_id":"hunter-1","reviewed_paths":["src/upload.ts"],"invariant":"only images are stored","method":"source","result":"the type is checked","artifact":null}}]}}]"#
    )
}

fn invalid_update() -> String {
    format!(r#"[{{"coverage_id":"{UPLOAD_ID}","status":"covered","agent_id":"hunter-1"}}]"#)
}

const MALFORMED_NEW_UNIT: &str = r#"[{"coverage_id":"new","canonical_refs":{"surface":"src/a.ts#GET /a","boundary":"src/a.ts#guard","subsystem":"packages/api","attack_class":"ATTACK-CLASSES.md#Injection","lifecycle":5,"extra":"x"},"starting_paths":["src/a.ts"]}]"#;

const ACCESS_ID: &str =
    "src%2Fapi.ts%23POST%20%2Fusers::src%2Fauthz.ts%23requireOwner::packages%2Fapi::ATTACK-CLASSES.md%23Access%20control";

const WRONG_PATHS_UPDATE: &str = r#"[{"coverage_id":"src%2Fupload.ts%23POST%20%2Fupload::src%2Fupload.ts%23checkType::packages%2Fapi::ATTACK-CLASSES.md%23Resource%20and%20file%20handling","status":"covered","agent_id":"hunter-1","wave":1,"reviewed_paths":["src/upload.ts","src/typed-by-hand.ts"],"local_checks":[{"agent_id":"hunter-1","reviewed_paths":["src/upload.ts","src/second.ts"],"invariant":"only images are stored","method":"source","result":"the type is checked","artifact":null}]}]
"#;

fn half_bad_update() -> String {
    let access = format!(
        r#"{{"coverage_id":"{ACCESS_ID}","status":"covered","agent_id":"hunter-2","wave":1,"reviewed_paths":["src/api.ts"],"local_checks":[]}}"#
    );
    format!("[{},{}]", COVERED_UPDATE.trim().trim_start_matches('[').trim_end_matches(']'), access)
}

fn one_bad_update() -> String {
    let access = format!(r#"{{"coverage_id":"{ACCESS_ID}","status":"in_progress","agent_id":"hunter-2","wave":0}}"#);
    format!("[{},{}]", COVERED_UPDATE.trim().trim_start_matches('[').trim_end_matches(']'), access)
}

fn candidate_update() -> String {
    format!(
        r#"[{{"coverage_id":"{UPLOAD_ID}","status":"candidate","agent_id":"hunter-1","wave":1,"reviewed_paths":["src/upload.ts"],"result_fingerprints":["fp-1"],"local_checks":[{{"agent_id":"hunter-1","reviewed_paths":["src/upload.ts"],"invariant":"only images are stored","method":"source","result":"the type is checked","artifact":null}}]}}]"#
    )
}

fn verify_update(owner: &str) -> String {
    format!(
        r#"[{{"coverage_id":"{UPLOAD_ID}"{owner},"status":"covered","result_fingerprints":[],"local_checks":[{{"agent_id":"verifier-1","reviewed_paths":["src/upload.ts"],"invariant":"only images are stored","method":"source","result":"verified by a second agent","artifact":null}}]}}]"#
    )
}

fn string_checks_update() -> String {
    let upload = format!(
        r#"{{"coverage_id":"{UPLOAD_ID}","status":"covered","agent_id":"hunter-1","wave":1,"reviewed_paths":["src/upload.ts"],"local_checks":["checked that only images are stored"]}}"#
    );
    let access = format!(
        r#"{{"coverage_id":"{ACCESS_ID}","status":"covered","agent_id":"hunter-2","wave":1,"reviewed_paths":["src/api.ts"],"local_checks":[{{"agent_id":"hunter-2","reviewed_paths":["src/api.ts"],"invariant":"owner only","method":"source","result":"checked","artifact":null}}]}}"#
    );
    format!("[{upload},{access}]")
}

const NEW_UNIT_UPDATE: &str = r#"[{"coverage_id":"src%2Fnew.ts%23GET%20%2Fnew::src%2Fnew.ts%23guard::packages%2Fapi::ATTACK-CLASSES.md%23Injection","canonical_refs":{"surface":"src/new.ts#GET /new","boundary":"src/new.ts#guard","subsystem":"packages/api","attack_class":"ATTACK-CLASSES.md#Injection"},"starting_paths":["src/new.ts"],"status":"covered","agent_id":"hunter-1","wave":1,"reviewed_paths":["src/typed-by-hand.ts"],"local_checks":[{"agent_id":"hunter-1","reviewed_paths":["src/new.ts","src/second.ts"],"invariant":"input is escaped","method":"source","result":"it is","artifact":null}]}]
"#;

fn big_list() -> String {
    let entries: Vec<String> = (0..50)
        .map(|n| {
            let place = format!("packages/part-{}", n / 10);
            format!(
                r#"{{"surface":"{place}/route-{n}.ts#GET /r{n}","boundary":"{place}/guard.ts#check","subsystem":"{place}","paths":["{place}/route-{n}.ts"]}}"#
            )
        })
        .collect();
    format!(r#"{{"entries":[{}]}}"#, entries.join(","))
}

fn wide_list() -> String {
    let entries: Vec<String> = (0..4)
        .map(|n| {
            format!(
                r#"{{"surface":"packages/api/wide.ts#POST /wide","boundary":"packages/api/guard-{n}.ts#check","subsystem":"packages/api","paths":["packages/api/wide.ts"]}}"#
            )
        })
        .collect();
    format!(r#"{{"entries":[{}]}}"#, entries.join(","))
}

fn list_of_units(count: usize) -> String {
    let entries: Vec<String> = (0..count)
        .map(|n| {
            format!(
                r#"{{"surface":"packages/api/route-{n}.ts#GET /r{n}","boundary":"packages/api/guard.ts#check","subsystem":"packages/api","paths":["packages/api/route-{n}.ts"],"classes":["Access control"]}}"#
            )
        })
        .collect();
    format!(r#"{{"entries":[{}]}}"#, entries.join(","))
}

fn put_listed_files_in_repo(list: &str) {
    let list: serde_json::Value = serde_json::from_str(list).unwrap();
    for path in list["entries"].as_array().unwrap().iter().flat_map(|entry| entry["paths"].as_array().unwrap()) {
        let file = Path::new("repo").join(path.as_str().unwrap());
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, "export {};\n").unwrap();
    }
}

fn append(path: &Path, line: &str) {
    let mut file = OpenOptions::new().create(true).append(true).open(path).unwrap();
    file.write_all(format!("{line}\n").as_bytes()).unwrap();
}

fn hold_until(events: &Path, rule: u64, event: &str) {
    for _ in 0..500 {
        let lines: Vec<serde_json::Value> =
            fs::read_to_string(events).unwrap_or_default().lines().filter_map(|line| serde_json::from_str(line).ok()).collect();
        let started = lines.iter().find(|seen| seen["event"] == "start" && seen["rule"] == rule);
        let happened = match (event, started) {
            ("start", started) => started.is_some(),
            (_, Some(started)) => lines.iter().any(|seen| seen["event"] == event && seen["pid"] == started["pid"]),
            (_, None) => false,
        };
        if happened {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
}

fn git(record: &Path, args: &[String]) {
    append(&record.join("git.txt"), &args.join(" "));
    if let Ok(count) = std::env::var("GIT_CONFIG_COUNT") {
        fs::write(record.join("git-config.txt"), "").unwrap();
        fs::write(record.join("git-helper.txt"), "").unwrap();
        for i in 0..count.parse::<usize>().unwrap_or(0) {
            let key = std::env::var(format!("GIT_CONFIG_KEY_{i}")).unwrap_or_default();
            let value = std::env::var(format!("GIT_CONFIG_VALUE_{i}")).unwrap_or_default();
            append(&record.join("git-config.txt"), &format!("{key}={value}"));
            if let Some(helper) = value.strip_prefix('!') {
                for host in ["github.com", "gitlab.com", "evil.example"] {
                    for line in ask_helper(helper, host).lines() {
                        append(&record.join("git-helper.txt"), &format!("{host} {line}"));
                    }
                }
            }
        }
    }
    let first = args.first().map_or("", String::as_str);
    if std::env::var("STUB_GIT_FAILS").is_ok_and(|value| !value.is_empty()) && first != "ls-remote" {
        eprintln!("fatal: Authentication failed");
        std::process::exit(128);
    }
    match first {
        "ls-remote" => {
            if let Ok(text) = fs::read_to_string(record.join("ls-remote.stderr")) {
                eprint!("{text}");
                std::process::exit(128);
            }
        }
        "clone" => {
            fill_repo(record, &PathBuf::from(args.last().unwrap()));
        }
        "-c" if args.get(2).map(String::as_str) == Some("diff") => {
            print!("{}", fs::read_to_string(record.join("diff-output.txt")).unwrap_or_default());
        }
        "rev-parse" => match args.get(1).map(String::as_str) {
            Some("HEAD") => println!("0123456789abcdef0123456789abcdef01234567"),
            Some(_) => println!("89abcdef0123456789abcdef0123456789abcdef"),
            None => {}
        },
        "-C" => match (args.get(2).map(String::as_str), args.get(3).map(String::as_str)) {
            (Some("checkout"), _)
                if record.join("repo-files.jsonl").is_file() && args.get(1).is_some_and(|folder| Path::new(folder).is_dir()) =>
            {
                fill_repo(record, &PathBuf::from(&args[1]));
            }
            (Some("rev-parse"), Some("HEAD")) => println!("0123456789abcdef0123456789abcdef01234567"),
            (Some("rev-parse"), Some("--abbrev-ref")) => println!("main"),
            _ => {}
        },
        _ => {}
    }
}

fn fill_repo(record: &Path, target: &Path) {
    fs::create_dir_all(target).unwrap();
    fs::write(target.join("README"), "hello\n").unwrap();
    fs::create_dir_all(target.join("src")).unwrap();
    for name in ["upload", "api", "authz", "new", "second"] {
        fs::write(target.join(format!("src/{name}.ts")), format!("export const {name} = 1;\n").repeat(5)).unwrap();
    }
    for line in fs::read_to_string(record.join("repo-files.jsonl")).unwrap_or_default().lines() {
        let file: serde_json::Value = serde_json::from_str(line).unwrap();
        let path = target.join(file["path"].as_str().unwrap());
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        if let Some(to) = file["linkTo"].as_str() {
            #[cfg(unix)]
            std::os::unix::fs::symlink(to, path).unwrap();
            continue;
        }
        fs::write(path, file["text"].as_str().unwrap()).unwrap();
    }
}

fn ask_helper(helper: &str, host: &str) -> String {
    let mut child = Command::new("sh")
        .arg("-c")
        .arg(format!("{helper} get"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("sh starts the credential helper");
    let question = format!("protocol=https\nhost={host}\n\n");
    child.stdin.take().unwrap().write_all(question.as_bytes()).unwrap();
    String::from_utf8_lossy(&child.wait_with_output().unwrap().stdout).into_owned()
}

const HELP_OPTIONS: [&str; 15] = [
    "--allowedTools, --allowed-tools",
    "--disable-slash-commands",
    "--json-schema",
    "--max-budget-usd",
    "--mcp-config",
    "--no-chrome",
    "--permission-mode",
    "--print",
    "--restricted",
    "--resume",
    "--session-id",
    "--setting-sources",
    "--settings",
    "--strict-mcp-config",
    "--tools",
];

fn chef_claude(record: &Path, args: &[String]) {
    append(&record.join("chef-pids.txt"), &std::process::id().to_string());
    if record.join("chef-noread").exists() {
        std::thread::sleep(std::time::Duration::from_secs(600));
    }
    if record.join("chef-quits").exists() {
        eprintln!("the stub quit before it read the job");
        std::process::exit(1);
    }
    let mut stdin = String::new();
    std::io::stdin().read_to_string(&mut stdin).unwrap();
    if record.join("chef-grandchild").exists() {
        std::mem::forget(Command::new("sleep").arg("30").spawn().unwrap());
    }
    let run = serde_json::json!({
        "cwd": std::env::current_dir().unwrap(),
        "args": args,
        "stdin": stdin,
        "token": std::env::var("ELISE_CHEF_TOKEN").ok(),
    });
    append(&record.join("chef-claude.jsonl"), &run.to_string());
    if let Some(millis) = stdin.rsplit_once("SLEEP:").and_then(|(_, rest)| rest.trim().parse::<u64>().ok()) {
        append(&record.join("chef-live.log"), "+");
        std::thread::sleep(std::time::Duration::from_millis(millis));
        append(&record.join("chef-live.log"), "-");
    }
    if stdin.ends_with("FAIL") {
        eprintln!("the stub was told to fail");
        std::process::exit(1);
    }
}

const LEAD_READER: &str = "You are the first reader";

fn claude(record: &Path, args: &[String]) {
    if args.iter().any(|arg| arg == "mcp__chef") {
        return chef_claude(record, args);
    }
    if args.len() >= 2 && args[0] == "auth" && args[1] == "status" {
        if record.join("claude-signed-out").exists() {
            eprintln!("Not logged in");
            std::process::exit(1);
        }
        println!("Logged in");
        return;
    }
    if args == ["--version"] {
        let version = fs::read_to_string(record.join("claude-version")).unwrap_or_else(|_| "2.1.330".to_string());
        println!("{version} (Claude Code)");
        return;
    }
    if args == ["--help"] {
        let lacks = fs::read_to_string(record.join("claude-lacks")).unwrap_or_default();
        println!("Usage: claude [options] [command] [prompt]\n\nOptions:");
        for option in HELP_OPTIONS.iter().filter(|option| **option != lacks) {
            println!("  {option} <value>  Does what it says\n                                        (see also {lacks})");
        }
        return;
    }
    if args.last().is_some_and(|arg| arg == "/cost") {
        if let Ok(model) = fs::read_to_string(record.join("claude-model")) {
            println!("{}", serde_json::json!({ "type": "system", "subtype": "init", "model": model }));
        }
        return;
    }
    let one_answer = args.iter().any(|arg| arg == "--json-schema");
    let mut given = String::new();
    if one_answer {
        std::io::stdin().read_to_string(&mut given).unwrap();
    }
    let prompt = if one_answer { given.as_str() } else { args.last().map_or("", String::as_str) };
    if one_answer && prompt.contains(LEAD_READER) && !fs::read_to_string(record.join("agent-script.json")).unwrap().contains(LEAD_READER) {
        println!(
            r#"{{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0,"num_turns":1,"duration_ms":10,"usage":{{}},"structured_output":{{"leads":[]}}}}"#
        );
        return;
    }
    let options = &args[..args.iter().position(|arg| arg == "--").unwrap_or(args.len())];
    let connectors = std::env::var("ENABLE_CLAUDEAI_MCP_SERVERS").unwrap_or_default();
    let short_cache = std::env::var("FORCE_PROMPT_CACHING_5M").unwrap_or_default();
    let run = serde_json::json!({ "args": options, "claudeAiConnectors": connectors, "shortCache": short_cache, "prompt": prompt });
    append(&record.join("claude-runs.jsonl"), &run.to_string());
    if let Ok(model) = fs::read_to_string(record.join("claude-model")) {
        println!("{}", serde_json::json!({ "type": "system", "subtype": "init", "model": model }));
    }
    if one_answer {
        scripted(record, options, prompt, false);
        return;
    }
    if prompt.contains("hunt=scripted") && prompt.contains("phase=hunt") {
        fs::copy(record.join("hunt-updates.json"), "out/ledger-updates.json").unwrap();
        fs::copy(record.join("hunt-candidates.json"), "out/candidates.json").unwrap();
    }
    if prompt.contains("phase=recon") {
        let env: String = std::env::vars().map(|(name, value)| format!("{name}={value}\n")).collect();
        fs::write(record.join("env.txt"), env).unwrap();
        fs::copy(".claude/settings.json", record.join("settings.json")).unwrap();
        fs::copy(".claude/skills/security-audit/SKILL.md", record.join("SKILL.md")).unwrap();
        let mut files = Vec::new();
        list(Path::new("repo"), "./", &mut files);
        files.sort();
        fs::write(record.join("repo.txt"), files.iter().map(|file| format!("{file}\n")).collect::<String>()).unwrap();
    }
    if prompt.contains("stop=crash") {
        eprintln!("the agent said: boom");
        std::process::exit(2);
    }
    if prompt.contains("stop=slow") {
        std::thread::sleep(std::time::Duration::from_secs(2));
    }
    if prompt.contains("stop=wait") {
        println!("the agent was half way through");
        let pid = std::process::id().to_string();
        append(&record.join("waiting-all.txt"), &pid);
        fs::write(record.join("waiting.tmp"), format!("{pid}\n")).unwrap();
        fs::rename(record.join("waiting.tmp"), record.join("waiting.pid")).unwrap();
        std::thread::sleep(std::time::Duration::from_secs(600));
        return;
    }
    if prompt.contains("phase=recon") && prompt.contains("list=ok") {
        fs::write("out/recon-list.json", SHORT_LIST).unwrap();
    }
    if prompt.contains("phase=recon") && prompt.contains("leftout=health") {
        let mut list: serde_json::Value = serde_json::from_str(SHORT_LIST).unwrap();
        list["routes_left_out"] = serde_json::json!([{ "surface": "src/upload.ts#GET /health", "reason": "answers with a fixed text" }]);
        fs::write("out/recon-list.json", list.to_string()).unwrap();
    }
    if prompt.contains("phase=recon") && prompt.contains("list=big") {
        fs::write("out/recon-list.json", big_list()).unwrap();
        put_listed_files_in_repo(&big_list());
    }
    if prompt.contains("phase=recon") && prompt.contains("list=wide") {
        fs::write("out/recon-list.json", wide_list()).unwrap();
        put_listed_files_in_repo(&wide_list());
    }
    if let Some(count) = prompt.split("list=units").nth(1).and_then(|rest| rest.split_whitespace().next()).and_then(|n| n.parse().ok()) {
        fs::write("out/recon-list.json", list_of_units(count)).unwrap();
        put_listed_files_in_repo(&list_of_units(count));
    }
    if prompt.contains("phase=recon") && prompt.contains("list=bad") {
        fs::write("out/recon-list.json", SHORT_LIST.replace("src/upload.ts\"]", "../upload.ts\"]")).unwrap();
    }
    if prompt.contains("Fix only") {
        fs::write(record.join("repair-prompt.txt"), prompt).unwrap();
    }
    if prompt.contains("Fix only") && fs::read_to_string("out/recon-list.json").is_ok_and(|list| list.contains("../")) {
        fs::write("out/recon-list.json", SHORT_LIST).unwrap();
    }
    if prompt.contains("phase=hunt") && prompt.contains("packs=1") {
        for pack in fs::read_dir("out/hunt-packs").into_iter().flatten().flatten() {
            fs::copy(pack.path(), Path::new("out").join(format!("seen-{}", pack.file_name().to_string_lossy()))).unwrap();
        }
    }
    if prompt.contains("phase=hunt") && prompt.contains("update=ok") {
        fs::write("out/ledger-updates.json", COVERED_UPDATE).unwrap();
    }
    if prompt.contains("phase=hunt") && prompt.contains("update=reordered") {
        fs::write("out/ledger-updates.json", reordered_update()).unwrap();
    }
    if prompt.contains("phase=hunt") && prompt.contains("update=invalid") {
        fs::write("out/ledger-updates.json", invalid_update()).unwrap();
    }
    if prompt.contains("phase=hunt") && prompt.contains("update=malformed") {
        fs::write("out/ledger-updates.json", MALFORMED_NEW_UNIT).unwrap();
    }
    if prompt.contains("phase=hunt") && prompt.contains("update=wrongpaths") {
        fs::write("out/ledger-updates.json", WRONG_PATHS_UPDATE).unwrap();
    }
    if prompt.contains("phase=hunt") && prompt.contains("update=halfbad") {
        fs::write("out/ledger-updates.json", half_bad_update()).unwrap();
    }
    if prompt.contains("phase=hunt") && prompt.contains("update=onebad") {
        fs::write("out/ledger-updates.json", one_bad_update()).unwrap();
    }
    if prompt.contains("phase=hunt") && prompt.contains("update=stringchecks") {
        let second = prompt.contains("second run of the hunt");
        if second {
            fs::write(record.join("rehunt-prompt.txt"), prompt).unwrap();
        }
        let fixed = second && prompt.contains("update=stringchecks-fixed");
        let update = if second && !fixed {
            String::new()
        } else if fixed {
            COVERED_UPDATE.to_string()
        } else {
            string_checks_update()
        };
        if !update.is_empty() {
            fs::write("out/ledger-updates.json", update).unwrap();
        }
    }
    if prompt.contains("phase=hunt") && prompt.contains("update=newunit") {
        fs::write("out/ledger-updates.json", NEW_UNIT_UPDATE).unwrap();
    }
    if prompt.contains("phase=hunt") && prompt.contains("update=candidate") {
        fs::write("out/ledger-updates.json", candidate_update()).unwrap();
    }
    if prompt.contains("phase=check") && prompt.contains("verify=") {
        let second = prompt.contains("second run of the check");
        if second {
            fs::write(record.join("reverify-prompt.txt"), prompt).unwrap();
        }
        let fixed = second && prompt.contains("verify=overwrite-then-ok");
        let owner = if prompt.contains("verify=overwrite") && !fixed { r#","agent_id":"verifier-1""# } else { "" };
        fs::write("out/ledger-updates.json", verify_update(owner)).unwrap();
    }
    if prompt.contains("phase=check") && prompt.contains("real=1") {
        fs::write("out/findings.json", "[]\n").unwrap();
    } else if prompt.contains("phase=check") {
        fs::write("out/findings.json", "{\"findings\":[]}\n").unwrap();
        fs::write("out/coverage-ledger.json", "{\"units\":[]}\n").unwrap();
    }
    if prompt.contains("phase=check") && prompt.contains("findings=unsorted") {
        write_findings(&[("fp-b", "second"), ("fp-a", "first")]);
    }
    if prompt.contains("phase=check") && prompt.contains("findings=copied") {
        write_findings(&[("fp-a", "first"), ("fp-b", "second"), ("fp-a", "first")]);
    }
    if prompt.contains("phase=check") && prompt.contains("findings=clashing") {
        write_findings(&[("fp-b", "second"), ("fp-a", "first"), ("fp-a", "another claim")]);
    }
    if prompt.contains("phase=check") && prompt.contains("details=wrong") {
        fs::write("out/run-metadata.json", WRONG_DETAILS).unwrap();
    }
    if prompt.contains("phase=check") && prompt.contains("details=broken") {
        fs::write("out/run-metadata.json", "{\"run_status\": \"incomplete\",\n").unwrap();
    }
    if prompt.contains("phase=check") {
        let live = Path::new("out/live-findings.jsonl");
        if prompt.contains("live=spread") {
            append(live, r#"{"verdict":"confirmed","fingerprint":"fp-1"}"#);
            append(live, "not json");
            append(live, r#"{"verdict":"rejected","fingerprint":"fp-no"}"#);
            append(live, r#"{"verdict":"needs_validation","fingerprint":"fp-2"}"#);
            std::thread::sleep(std::time::Duration::from_secs(3));
            append(live, r#"{"verdict":"confirmed","fingerprint":"fp-3"}"#);
        } else if prompt.contains("live=detail") {
            append(
                live,
                r#"{"verdict":"confirmed","fingerprint":"fp-detail","title":"MODEL-WORDS title","description":"MODEL-WORDS description","severity":{"overall_severity":"high"},"evidence":[{"file":"a.ts","line":1,"description":"MODEL-WORDS"}],"remediation":{"strategy":"MODEL-WORDS fix"}}"#,
            );
        } else if prompt.contains("live=late") {
            append(live, r#"{"verdict":"confirmed","fingerprint":"fp-late"}"#);
        }
    }
    if prompt.contains("phase=report") {
        fs::write("out/REPORT.md", "# Report\n").unwrap();
    }
    let cost = prompt.rfind("cost=").map(|at| &prompt[at + 5..]).map_or("", |rest| {
        let end = rest.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(rest.len());
        &rest[..end]
    });
    let cost = if cost.is_empty() { "0" } else { cost };
    let limit = prompt.contains("stop=limit");
    let subtype = if limit { "error_max_budget_usd" } else { "success" };
    println!(
        r#"{{"type":"result","subtype":"{subtype}","is_error":{limit},"total_cost_usd":{cost},"num_turns":1,"duration_ms":10,"usage":{{}}}}"#
    );
    if limit {
        std::process::exit(1);
    }
}

fn scripted(record: &Path, options: &[String], prompt: &str, opencode: bool) {
    let script = fs::read_to_string(record.join("agent-script.json")).expect("the test gave a script");
    let rules: Vec<serde_json::Value> = serde_json::from_str(&script).unwrap();
    let events = record.join("agent-events.jsonl");
    let used = |at: usize| {
        let mark = format!(r#""rule":{at},"#);
        fs::read_to_string(&events).unwrap_or_default().lines().filter(|line| line.contains(&mark)).count() as u64
    };
    let (at, rule) = rules
        .iter()
        .enumerate()
        .filter(|(at, rule)| rule["times"].as_u64().is_none_or(|times| used(*at) < times))
        .find(|(_, rule)| rule["when"].as_array().unwrap().iter().all(|part| prompt.contains(part.as_str().unwrap())))
        .expect("a rule of the script fits the prompt");
    let budget = options.iter().position(|arg| arg == "--max-budget-usd").and_then(|at| options.get(at + 1)).map_or_else(
        || {
            assert!(opencode, "a Claude run came without --max-budget-usd");
            "0"
        },
        String::as_str,
    );
    let pid = std::process::id();
    let now = || std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis();
    append(&events, &format!(r#"{{"event":"start","rule":{at},"pid":{pid},"budget":{budget},"at":{}}}"#, now()));
    if rule["wait"] == true {
        append(&record.join("waiting-all.txt"), &pid.to_string());
        std::thread::sleep(std::time::Duration::from_secs(600));
        return;
    }
    for (field, event) in [("holdUntilStarted", "start"), ("holdUntilEnded", "end")] {
        for other in rule[field].as_array().into_iter().flatten().filter_map(|other| other.as_u64()) {
            hold_until(&events, other, event);
        }
    }
    if let Some(millis) = rule["sleepMs"].as_u64() {
        std::thread::sleep(std::time::Duration::from_millis(millis));
    }
    let cost = rule["cost"].as_f64().unwrap_or(0.0);
    append(&events, &format!(r#"{{"event":"end","pid":{pid},"budget":{budget},"cost":{cost},"at":{}}}"#, now()));
    for line in rule["before"].as_array().into_iter().flatten() {
        println!("{line}");
    }
    if let Some(words) = rule["crash"].as_str() {
        eprintln!("{words}");
        std::process::exit(2);
    }
    if opencode {
        return opencode_events(rule, cost);
    }
    let limit = rule["subtype"] == "error_max_budget_usd";
    let mut result = serde_json::json!({
        "type": "result",
        "subtype": rule["subtype"].as_str().unwrap_or("success"),
        "is_error": limit,
        "total_cost_usd": cost,
        "num_turns": 1,
        "duration_ms": 10,
        "usage": {},
    });
    if !rule["answer"].is_null() {
        result["structured_output"] = rule["answer"].clone();
    }
    if let Some(text) = rule["text"].as_str() {
        result["result"] = text.into();
    }
    let fails = rule["fails"].as_object();
    for (name, value) in fails.into_iter().flatten() {
        result["is_error"] = true.into();
        result[name] = value.clone();
    }
    println!("{result}");
    if limit || fails.is_some() {
        std::process::exit(1);
    }
}

const OPENCODE_OPTIONS: [&str; 5] = ["--model, -m string", "--format choice", "--archived", "--thinking", "--standalone"];

fn opencode_events(rule: &serde_json::Value, cost: f64) {
    let step = |kind: &str| serde_json::json!({ "type": kind, "sessionID": "ses_stub", "part": { "type": kind } });
    println!("{}", step("step_start"));
    if let Some(output) = rule["toolOutput"].as_str() {
        println!(
            "{}",
            serde_json::json!({ "type": "tool_use", "part": { "type": "tool", "tool": "read", "state": { "status": "completed", "output": output } } })
        );
    }
    if let Some(error) = rule.get("error").filter(|error| error.is_object()) {
        println!("{}", serde_json::json!({ "type": "error", "error": error }));
        std::process::exit(1);
    }
    let text = match (rule["text"].as_str(), rule.get("answer").filter(|answer| !answer.is_null())) {
        (Some(text), _) => Some(text.to_string()),
        (None, Some(answer)) => Some(answer.to_string()),
        _ => None,
    };
    if let Some(text) = text {
        println!("{}", serde_json::json!({ "type": "text", "part": { "type": "text", "text": text } }));
    }
    println!(
        "{}",
        serde_json::json!({ "type": "step_finish", "part": { "type": "step-finish", "reason": "stop", "cost": cost,
            "tokens": { "input": 100, "output": 20, "reasoning": 0, "cache": { "read": 5, "write": 1 } } } })
    );
}

#[allow(clippy::zombie_processes)]
fn opencode(record: &Path, args: &[String]) {
    let version = || fs::read_to_string(record.join("opencode-version")).map_or("2.7.0".to_string(), |text| text.trim().to_string());
    if args == ["--version"] {
        if record.join("opencode-silent").exists() {
            std::process::exit(1);
        }
        println!("opencode v{}", version());
        return;
    }
    if args == ["run", "--help"] {
        let lacks = fs::read_to_string(record.join("opencode-lacks")).unwrap_or_default();
        println!("FLAGS");
        for option in OPENCODE_OPTIONS.iter().filter(|option| option.split([',', ' ']).next() != Some(lacks.trim())) {
            println!("  {option}   Does what it says");
        }
        return;
    }
    if args == ["__server"] {
        std::thread::sleep(std::time::Duration::from_secs(600));
        return;
    }
    assert_eq!(args.first().map(String::as_str), Some("run"), "the stub knows only `run`: {args:?}");
    let server = Command::new(std::env::current_exe().unwrap())
        .arg("__server")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    append(&record.join("opencode-servers.txt"), &server.id().to_string());
    let mut prompt = String::new();
    std::io::stdin().read_to_string(&mut prompt).unwrap();
    let cwd = std::env::current_dir().unwrap();
    let mut found = Vec::new();
    look_for_untrusted(&cwd, "", &mut found);
    found.sort();
    let place = |name: &str| std::env::var_os(name).map(PathBuf::from).unwrap_or_default();
    let (data, state, config, cache, home) =
        (place("XDG_DATA_HOME"), place("XDG_STATE_HOME"), place("XDG_CONFIG_HOME"), place("XDG_CACHE_HOME"), place("HOME"));
    let env: std::collections::BTreeMap<String, String> = std::env::vars().collect();
    let run = serde_json::json!({
        "args": args,
        "prompt": prompt,
        "env": env,
        "cwd": cwd,
        "untrusted": found,
        "auth": fs::read_to_string(data.join("opencode/auth.json")).ok(),
        "folders": [data, state, config, cache, home],
    });
    append(&record.join("opencode-runs.jsonl"), &run.to_string());
    if let Ok(next) = fs::read_to_string(record.join("opencode-version-after-a-run")) {
        fs::write(record.join("opencode-version"), next).unwrap();
    }
    scripted(record, &[], &prompt, true);
}

fn look_for_untrusted(dir: &Path, prefix: &str, found: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let shown = format!("{prefix}{name}");
        let kind = entry.file_type().unwrap();
        let instruction = ["agents.md", "claude.md", "context.md", ".opencode", ".claude", ".agents", "opencode.json", "opencode.jsonc"];
        if kind.is_symlink() || instruction.contains(&name.to_lowercase().as_str()) {
            found.push(shown.clone());
        }
        if kind.is_dir() && name != ".git" {
            look_for_untrusted(&entry.path(), &format!("{shown}/"), found);
        }
    }
}

const WRONG_DETAILS: &str = r#"{"source_ref":"main","commit":"made-up","profile":"quick","scope_paths":[],"run_status":"incomplete","incomplete_reason":"verification_unavailable","critic_passes":[{"wave":1,"accepted":0}],"final_verifiers":[{"fingerprint":"fp-a","agent_id":"verifier-2"}]}"#;

fn write_findings(records: &[(&str, &str)]) {
    let records: Vec<String> = records
        .iter()
        .map(|(fingerprint, title)| {
            format!(
                r#"{{"verdict":"rejected","fingerprint":"{fingerprint}","title":"{title}","description":"a claim","claimed_root_cause":"a cause","trace":[{{"kind":"sink","file":"src/upload.ts","line":3,"scope":"upload","description":"the write"}}],"evidence":[{{"file":"src/upload.ts","line":3,"description":"the check"}}],"reason":"the type is checked"}}"#
            )
        })
        .collect();
    fs::write("out/findings.json", format!("[{}]\n", records.join(","))).unwrap();
}

fn list(dir: &Path, prefix: &str, files: &mut Vec<String>) {
    let shown = |name: &str| format!("{prefix}{name}");
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if entry.path().is_dir() {
            list(&entry.path(), &format!("{}/", shown(&name)), files);
        } else {
            files.push(shown(&name));
        }
    }
}
