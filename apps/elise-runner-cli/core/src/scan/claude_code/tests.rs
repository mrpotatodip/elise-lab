use super::super::agent::{Access, AgentOutcome, End, FailureKind};
use super::super::files::Report;
use super::super::job::Job;
use super::super::phases::MINUTE;
use super::super::spend::budget_for;
#[cfg(unix)]
use super::super::tests::{
    costs_of, executable, git_stage, lines_of, phased_job, plain_job, resuming, scan_by, stage, Stage, FAILS_IN_HUNT, THEN_RUNS,
};
use super::super::tests::{full_job, test_job};
use super::limits::{agent_args, agent_settings_json, write_agent_settings, AGENT_DENY_RULES, ONE_AGENT_TOOLS, SUB_AGENT_TOOLS};
use super::run::{outcome_of, Waited};
use super::stream::{agent_end, cost_of, last_result, AgentEnd};
use super::ClaudeCode;
use serde_json::json;
use std::fs;
use std::path::PathBuf;
use std::time::Duration;

// A shell, or a tool that reaches the web, would let a repository's prompt injection reach
// outside the work folder.
#[test]
fn no_kind_of_run_is_offered_a_shell_or_the_web() {
    for tool in ONE_AGENT_TOOLS.iter().chain(SUB_AGENT_TOOLS) {
        for banned in ["Bash", "PowerShell", "Monitor", "NotebookEdit", "WebFetch", "WebSearch", "default"] {
            assert!(!tool.contains(banned), "{tool} must not be offered");
        }
    }
}

#[test]
fn the_agent_is_started_with_that_budget() {
    let job = full_job(Some(12.0), 50.0);
    let args = agent_args(&job.model, &job.effort, ONE_AGENT_TOOLS, &job.prompt, budget_for(&job));
    let at = args.iter().position(|a| a == "--max-budget-usd").expect("--max-budget-usd must be passed");

    assert_eq!(args[at + 1], "12");
}

// The agent reports its own end in its JSON result. Hitting the limit is told apart from any other
// failure, whatever exit code `claude` gives.
#[test]
fn the_end_of_the_agent_tells_its_budget_limit_from_a_failure() {
    let capped = r#"{"type":"result","subtype":"error_max_budget_usd","is_error":true}"#;
    let fine = r#"{"type":"result","subtype":"success","is_error":false}"#;

    assert_eq!(agent_end(true, fine, true), Ok(AgentEnd::Finished));
    assert_eq!(agent_end(false, capped, true), Ok(AgentEnd::CapReached));
    assert_eq!(agent_end(true, capped, true), Ok(AgentEnd::CapReached));
    assert_eq!(agent_end(false, fine, true), Err(()));
    assert_eq!(agent_end(false, capped, false), Err(()), "a lite job has no budget-limit path");
}

// The person's own settings would add their allow rules. What the agent is started with must
// load the project source only: never `user` or `local`, no `--settings` file of theirs, and
// not `--bare`, which would also drop their login.
#[test]
fn agent_loads_only_the_project_settings_source() {
    let job = test_job();
    let args = agent_args(&job.model, &job.effort, ONE_AGENT_TOOLS, &job.prompt, 1.0);
    let at = args.iter().position(|a| a == "--setting-sources").expect("--setting-sources must be passed");
    assert_eq!(args[at + 1], "project");
    assert_eq!(args.iter().filter(|a| *a == "--setting-sources").count(), 1);
    for banned in ["--bare", "--settings", "--add-dir", "--plugin-dir", "--mcp-config", "--dangerously-skip-permissions"] {
        assert!(!args.iter().any(|a| a == banned), "{banned} must not be passed");
    }
}

#[test]
fn a_run_is_offered_its_own_list_and_nothing_is_approved_in_advance() {
    let job = test_job();
    let args = agent_args(&job.model, &job.effort, &["Read", "Grep"], &job.prompt, 1.0);
    let at = args.iter().position(|a| a == "--tools").expect("--tools must be passed");
    assert_eq!(args[at + 1], "Read,Grep");
    assert!(!args.iter().any(|a| a == "--allowedTools" || a == "--allowed-tools"));
    let mode = args.iter().position(|a| a == "--permission-mode").expect("--permission-mode must be passed");
    assert_eq!(args[mode + 1], "acceptEdits");
    // The prompt comes last, after `--`, so a prompt that starts with a dash is not a flag.
    assert_eq!(&args[args.len() - 2..], ["--".to_string(), test_job().prompt]);
}

// The settings file only denies, and it must stop a rule the person has on `curl` from mattering.
#[test]
fn agent_settings_deny_the_network_and_grant_nothing() {
    let json = agent_settings_json(false);
    assert!(!json.contains("\"allow\""), "the settings file must not grant anything");
    assert!(!json.contains("\"ask\""));
    for rule in [
        "Bash(curl:*)",
        "Bash(wget:*)",
        "Bash(ssh:*)",
        "Bash(git push:*)",
        "WebFetch",
        "WebSearch",
        "Edit(.claude/**)",
        "Write(.claude/**)",
    ] {
        assert!(json.contains(&format!("\"{rule}\"")), "{rule} must be denied");
    }
    for rule in AGENT_DENY_RULES {
        assert!(!rule.contains('"') && !rule.contains('\\'), "{rule} would break the JSON");
    }
    // Nothing a run is offered may also be denied: a deny wins and the scan would fail.
    for offered in ONE_AGENT_TOOLS.iter().chain(SUB_AGENT_TOOLS) {
        assert!(!AGENT_DENY_RULES.contains(offered), "{offered} is both offered and denied");
    }
}

#[test]
fn agent_settings_are_written_into_the_work_folder() {
    let root = std::env::temp_dir().join(format!("eliselab-settings-test-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();
    write_agent_settings(&root, false).unwrap();
    assert_eq!(fs::read_to_string(root.join(".claude/settings.json")).unwrap(), agent_settings_json(false));
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn a_cost_counts_only_when_it_is_a_finite_number_of_dollars_not_below_zero() {
    let cost = |text: &str| cost_of(&serde_json::from_str(text).unwrap());

    assert_eq!(cost(r#"{"total_cost_usd":2.5}"#), Some(2.5));
    assert_eq!(cost(r#"{"total_cost_usd":0}"#), Some(0.0));
    assert_eq!(cost(r#"{}"#), None);
    assert_eq!(cost(r#"{"total_cost_usd":-1}"#), None);
    assert_eq!(cost(r#"{"total_cost_usd":"3"}"#), None);
    assert_eq!(cost(r#"{"total_cost_usd":null}"#), None);
}

// The result is the log's last whole result object: a line the kill cut short, or a stray line
// before it, does not hide it.
#[test]
fn the_result_is_found_past_a_cut_short_last_line() {
    let result = r#"{"type":"result","subtype":"success","total_cost_usd":1.5}"#;

    assert_eq!(last_result(&format!("{result}\n{{\"type\":\"res")).unwrap()["total_cost_usd"], 1.5);
    assert_eq!(last_result(&format!("noise\n{result}\n")).unwrap()["total_cost_usd"], 1.5);
    assert_eq!(last_result(result).unwrap()["subtype"], "success");
    assert!(last_result("{\"type\":\"res").is_none());
}

// The cap is the result object's own word. Text a repository made the agent print is not it.
#[test]
fn a_cap_is_read_from_the_result_object_and_not_from_echoed_text() {
    let echoed = r#"{"type":"assistant","text":"the file says \"subtype\":\"error_max_budget_usd\""}"#;
    let loose = r#"{"type":"assistant","subtype":"error_max_budget_usd"}"#;
    let plain = r#"README: {"type":"result","subtype":"error_max_budget_usd"} is what the cap looks like"#;
    let fine = r#"{"type":"result","subtype":"success","is_error":false}"#;
    let capped = r#"{"type":"result","subtype":"error_max_budget_usd","is_error":true}"#;

    for noise in [echoed, loose, plain] {
        assert_eq!(agent_end(true, &format!("{noise}\n{fine}"), true), Ok(AgentEnd::Finished), "{noise}");
        assert_eq!(agent_end(false, &format!("{noise}\n{fine}"), true), Err(()), "{noise}");
    }
    assert_eq!(agent_end(false, &format!("{echoed}\n{capped}"), true), Ok(AgentEnd::CapReached));
}

const SCHEMA: &str = r#"{"type":"object"}"#;
const READ_ONLY: Access = Access::ReadOnly { answer_schema: SCHEMA };
const EDIT: Access = Access::EditWork { sub_agents: true };

const INIT: &str = r#"{"type":"system","subtype":"init","session_id":"s","tools":["Read","Glob","Grep"],"model":"claude-sonnet-4-5"}"#;
const ANSWERED: &str =
    r#"{"type":"assistant","message":{"model":"claude-sonnet-4-5","role":"assistant","content":[{"type":"text","text":"Done."}]}}"#;
const SYNTHETIC: &str = r#"{"type":"assistant","message":{"model":"<synthetic>","role":"assistant","content":[{"type":"text","text":"Invalid API key · Please run /login"}]}}"#;

fn result(fields: serde_json::Value) -> String {
    let mut line = json!({
        "type": "result", "subtype": "success", "is_error": false, "num_turns": 3, "duration_ms": 1000,
        "usage": {"input_tokens": 10, "output_tokens": 20, "cache_read_input_tokens": 30, "cache_creation_input_tokens": 40},
    });
    for (name, value) in fields.as_object().unwrap() {
        line[name] = value.clone();
    }
    line.to_string()
}

fn log(lines: &[&str]) -> String {
    lines.iter().map(|line| format!("{line}\n")).collect()
}

fn read(access: Access, success: bool, code: i32, stdout: &str, stderr: &str) -> AgentOutcome {
    let waited = Waited::Exited { success, code };
    outcome_of(access, true, Duration::from_secs(600), waited, stdout, stderr, PathBuf::from("agent-x.log"))
}

fn kind_of(outcome: &AgentOutcome) -> Option<&FailureKind> {
    match &outcome.end {
        End::Failed { kind, .. } => Some(kind),
        _ => None,
    }
}

#[test]
fn a_read_only_run_that_answers_gives_its_answer_usage_and_cost() {
    let done = result(json!({"total_cost_usd": 0.42, "structured_output": {"verdict": "safe"}}));

    let outcome = read(READ_ONLY, true, 0, &log(&[INIT, ANSWERED, &done]), "");

    assert_eq!(outcome.end, End::Done);
    assert_eq!(outcome.answer, Some(json!({"verdict": "safe"})));
    let usage = outcome.usage.unwrap();
    assert_eq!(usage.cost_usd, Some(0.42));
    assert_eq!(
        (usage.input_tokens, usage.output_tokens, usage.cache_read_tokens, usage.cache_write_tokens, usage.turns, usage.duration_ms),
        (10, 20, 30, 40, Some(3), Some(1000))
    );
    assert!(outcome.may_have_spent);
}

#[test]
fn each_failure_claude_reports_is_sorted_into_its_kind() {
    let limit = result(
        json!({"is_error": true, "api_error_status": 429, "total_cost_usd": 0, "result": "You've hit your 5-hour limit · resets 5:40pm (Pacific/Auckland)"}),
    );
    let overloaded = result(json!({"is_error": true, "total_cost_usd": 0, "result": "API Error: Repeated 529 Overloaded errors"}));
    let signed_out =
        result(json!({"is_error": true, "api_error_status": 401, "total_cost_usd": 0, "result": "Invalid API key · Please run /login"}));
    let cases: [(&str, String, &str, FailureKind); 4] = [
        ("limit reached", log(&[INIT, ANSWERED, &limit]), "", FailureKind::LimitReached { resets_at: None }),
        ("overloaded", log(&[INIT, ANSWERED, &overloaded]), "", FailureKind::Overloaded),
        ("signed out", log(&[INIT, SYNTHETIC, &signed_out]), "", FailureKind::SignedOut),
        ("other", log(&[INIT]), "TypeError: cannot read properties of undefined", FailureKind::Other),
    ];

    for (name, stdout, stderr, kind) in cases {
        let outcome = read(READ_ONLY, false, 1, &stdout, stderr);

        assert_eq!(kind_of(&outcome), Some(&kind), "{name}: {:?}", outcome.end);
        assert_eq!(outcome.answer, None, "{name}");
    }
}

#[test]
fn a_run_no_model_answered_in_has_spent_nothing() {
    let signed_out =
        result(json!({"is_error": true, "api_error_status": 401, "total_cost_usd": 0, "result": "Invalid API key · Please run /login"}));

    let synthetic = read(READ_ONLY, false, 1, &log(&[INIT, SYNTHETIC, &signed_out]), "");
    let crashed = read(EDIT, false, 2, "", "the agent said: boom");

    assert!(!synthetic.may_have_spent);
    assert!(!crashed.may_have_spent);
    assert!(crashed.usage.is_none());
}

#[test]
fn a_run_its_budget_stopped_ends_budget_spent_with_what_it_spent() {
    let capped = result(json!({"subtype": "error_max_budget_usd", "is_error": true, "total_cost_usd": 2.0}));

    for (access, success) in [(READ_ONLY, false), (EDIT, false), (EDIT, true)] {
        let outcome = read(access, success, 1, &log(&[INIT, ANSWERED, &capped]), "");

        assert_eq!(outcome.end, End::BudgetSpent);
        assert_eq!(outcome.usage.unwrap().cost_usd, Some(2.0));
    }
}

#[test]
fn an_edit_run_without_a_budget_limit_reads_the_budget_stop_as_a_failure() {
    let capped = result(json!({"subtype": "error_max_budget_usd", "is_error": true, "total_cost_usd": 2.0}));
    let waited = Waited::Exited { success: false, code: 1 };

    let outcome = outcome_of(EDIT, false, Duration::from_secs(600), waited, &log(&[INIT, &capped]), "", PathBuf::from("agent.log"));

    assert_eq!(kind_of(&outcome), Some(&FailureKind::Other));
}

#[test]
fn a_result_with_no_usable_cost_leaves_the_cost_out() {
    for cost in [None, Some(json!(-2)), Some(json!("3")), Some(serde_json::Value::Null)] {
        let fields = match &cost {
            Some(cost) => json!({"total_cost_usd": cost}),
            None => json!({}),
        };

        let outcome = read(EDIT, true, 0, &log(&[INIT, ANSWERED, &result(fields)]), "");

        assert_eq!(outcome.end, End::Done, "{cost:?}");
        let usage = outcome.usage.unwrap();
        assert_eq!(usage.cost_usd, None, "{cost:?}");
        assert_eq!(usage.output_tokens, 20, "{cost:?}");
    }
}

#[test]
fn a_read_only_run_that_gives_up_on_the_answer_ends_with_no_answer() {
    let gave_up = result(json!({"subtype": "error_max_structured_output_retries", "is_error": true, "total_cost_usd": 0.3}));

    let outcome = read(READ_ONLY, false, 1, &log(&[INIT, ANSWERED, &gave_up]), "");

    assert_eq!(outcome.end, End::NoAnswer);
    assert_eq!(outcome.usage.unwrap().cost_usd, Some(0.3));
}

// A refusal such as a plan's usage limit is in the agent's JSON `result`, with nothing on stderr. An
// edit run's failure starts with that sentence, not with a cut-off piece of the JSON.
#[test]
fn an_edit_run_the_plan_refused_says_so_in_the_agents_own_words() {
    let limit =
        result(json!({"is_error": true, "total_cost_usd": 0, "result": "You've hit your 5-hour limit · resets 5:40pm (Pacific/Auckland)"}));

    let outcome = read(EDIT, false, 1, &log(&[INIT, &limit]), "");

    let End::Failed { kind: FailureKind::Other, said } = outcome.end else {
        panic!("not a failure: {:?}", outcome.end);
    };
    assert!(said.starts_with("claude exited 1: You've hit your 5-hour limit · resets 5:40pm (Pacific/Auckland)"), "{said}");
    assert!(said.contains("The end of the agent's output:"), "{said}");
}

#[test]
fn a_run_that_timed_out_keeps_the_usage_its_log_reported() {
    let done = result(json!({"total_cost_usd": 3.0}));
    let cut = format!("{}{{\"type\":\"res", log(&[INIT, &done]));

    let outcome = outcome_of(EDIT, true, Duration::from_secs(45 * 60), Waited::TimedOut, &cut, "", PathBuf::from("agent-hunt.log"));

    assert_eq!(outcome.end, End::TimedOut { minutes: 45 });
    assert_eq!(outcome.usage.unwrap().cost_usd, Some(3.0));
    assert!(outcome.may_have_spent);
}

// -----
// A Scan against a stub `claude` that writes what the real one would. It reads what to do from its
// prompt (`phase=hunt`, `cost=4`, `stop=limit`, `stop=crash`, `stop=hang`) and records each call in
// `calls.txt` (its budget, then the prompt) and `args.txt` (all its arguments).
// -----
const STUB_CLAUDE: &str = r#"#!/bin/sh
for a in "$@"; do prompt="$a"; done
prev=""; budget=""
for a in "$@"; do
  if [ "$prev" = "--max-budget-usd" ]; then budget="$a"; fi
  prev="$a"
done
printf '%s|%s\n' "$budget" "$prompt" | sed 's/ A unit in ledger-updates.json looks like this: .* a candidate unit lists at least one\.//' >> calls.txt
printf '%s\n' "$*" >> args.txt
cost=$(printf '%s' "$prompt" | sed -n 's/.*[^o]cost=\(-\{0,1\}[0-9.]*\).*/\1/p')
case "$prompt" in
  *"stop=crash"*) echo "the agent said: boom" >&2; exit 2 ;;
esac
case "$prompt" in
  *"phase=recon"*) echo recon > out/recon.md ;;
  *"phase=hunt"*) echo hunt > out/hunt.md ;;
  *"phase=check"*) echo '{"findings":[]}' > out/findings.json; echo '{"units":[]}' > out/coverage-ledger.json ;;
  *"phase=report"*) echo '# Report' > out/REPORT.md ;;
esac
case "$prompt" in
  *"ledger=1"*) echo '[{"coverage_id":"a","status":"covered","unresolved":[]},{"coverage_id":"b","status":"planned","unresolved":[]},{"coverage_id":"c","status":"in_progress","unresolved":[]}]' > out/coverage-ledger.json ;;
esac
subtype=success; code=0
case "$prompt" in
  *"stop=limit"*) subtype=error_max_budget_usd; code=1 ;;
esac
printf '{"type":"result","subtype":"%s","is_error":false,"total_cost_usd":%s,"num_turns":3,"duration_ms":1000,"usage":{"input_tokens":10,"output_tokens":20,"cache_read_input_tokens":30,"cache_creation_input_tokens":40}}\n' "$subtype" "${cost:-0}"
case "$prompt" in
  *"stop=hang"*) printf '{"type":"res'; exec sleep 30 ;;
esac
exit $code
"#;

#[cfg(unix)]
fn claude_stage(name: &str) -> Stage {
    let mut stage = stage(&format!("claude-{name}"));
    let claude = stage.root.join("bin").join("claude");
    executable(&claude, STUB_CLAUDE);
    stage.tools.claude = Some(claude);
    stage
}

#[cfg(unix)]
fn claude_git_stage(name: &str) -> Stage {
    let mut stage = git_stage(&format!("claude-{name}"));
    let claude = stage.root.join("bin").join("claude");
    executable(&claude, STUB_CLAUDE);
    stage.tools.claude = Some(claude);
    stage
}

#[cfg(unix)]
fn scan_on_claude(stage: &Stage, job: &Job) -> Report {
    scan_on_claude_in(stage, job, MINUTE)
}

#[cfg(unix)]
fn scan_on_claude_in(stage: &Stage, job: &Job, minute: Duration) -> Report {
    scan_by(stage, job, &ClaudeCode::new(&stage.tools), minute, &|_| {})
}

#[cfg(unix)]
fn kept_on_claude(name: &str, prompts: [&str; 4]) -> Stage {
    let stage = claude_git_stage(name);
    let first = scan_on_claude(&stage, &phased_job(prompts));
    assert_eq!(first.state, "failed", "{:?}", first.error);
    fs::remove_file(stage.work.join("calls.txt")).ok();
    stage
}

#[cfg(unix)]
fn claude_calls(stage: &Stage) -> String {
    fs::read_to_string(stage.work.join("calls.txt")).unwrap_or_default()
}

fn last_json(log: &str) -> serde_json::Value {
    serde_json::from_str(log.trim().lines().last().unwrap()).unwrap()
}

fn offered_to(args: &str) -> String {
    args.split_once("--tools ").and_then(|(_, rest)| rest.split_whitespace().next()).unwrap_or_default().to_string()
}

// The engine reads the last JSON object of the log as the Scan's usage: it must be the sum.
#[cfg(unix)]
#[test]
fn the_last_line_of_the_log_sums_the_phases() {
    let stage = claude_stage("sum");

    let report = scan_on_claude(&stage, &plain_job());

    let sum = last_json(report.agent_log.as_deref().unwrap());
    assert_eq!(sum["total_cost_usd"], 9.0);
    assert_eq!(sum["num_turns"], 12);
    assert_eq!(sum["duration_ms"], 4000);
    assert_eq!(sum["usage"]["input_tokens"], 40);
    assert_eq!(sum["usage"]["output_tokens"], 80);
    assert_eq!(sum["usage"]["cache_read_input_tokens"], 120);
    assert_eq!(sum["usage"]["cache_creation_input_tokens"], 160);
    assert_eq!(sum["subtype"], "success");
    let _ = fs::remove_dir_all(&stage.root);
}

#[cfg(unix)]
#[test]
fn each_phase_is_started_with_its_own_tools() {
    let stage = claude_stage("tools");

    let report = scan_on_claude(&stage, &plain_job());

    assert_eq!(report.state, "succeeded", "{:?}", report.error);
    let offered: Vec<String> = lines_of(stage.work.join("args.txt")).iter().map(|run| offered_to(run)).collect();
    let alone = ONE_AGENT_TOOLS.join(",");
    let with_sub_agents = SUB_AGENT_TOOLS.join(",");
    assert_eq!(offered, [alone.clone(), with_sub_agents.clone(), with_sub_agents, alone]);
    let _ = fs::remove_dir_all(&stage.root);
}

#[cfg(unix)]
#[test]
fn a_scan_leaves_the_deny_rules_in_the_work_folder_for_its_runs() {
    let stage = claude_stage("permissions");

    scan_on_claude(&stage, &plain_job());

    assert_eq!(fs::read_to_string(stage.work.join(".claude/settings.json")).unwrap(), agent_settings_json(false));
    let _ = fs::remove_dir_all(&stage.root);
}

// A Phase that outran its slot was killed, but the result it had printed is still what it spent.
// The line the kill cut short is ignored, and the failed Scan still sends the sum.
#[cfg(unix)]
#[test]
fn a_phase_that_times_out_still_counts_what_its_log_says_it_spent() {
    let stage = claude_stage("timeout");
    let job = phased_job(["phase=recon cost=1", "phase=hunt stop=hang cost=3", "phase=check cost=1", "phase=report cost=1"]);

    let report = scan_on_claude_in(&stage, &job, Duration::from_millis(250));

    assert_eq!(report.state, "failed");
    let said = report.error.clone().unwrap();
    assert!(said.contains("hunt phase") && said.contains("ran longer than"), "{said}");
    let sum = last_json(report.agent_log.as_deref().unwrap());
    assert_eq!(sum["total_cost_usd"], 4.0);
    assert_eq!(sum["num_turns"], 6);
    let _ = fs::remove_dir_all(&stage.root);
}

#[cfg(unix)]
#[test]
fn a_resume_after_recon_starts_with_the_pool_less_what_the_log_shows_was_spent() {
    let stage = kept_on_claude("resume-pool", FAILS_IN_HUNT);

    let report = scan_on_claude(&stage, &resuming(THEN_RUNS, "s1"));

    assert_eq!(report.state, "succeeded", "{:?}", report.error);
    let calls = claude_calls(&stage);
    assert!(calls.starts_with("9|phase=hunt cost=2"), "the pool is 12 less the 3 recon spent: {calls}");
    assert!(calls.ends_with("\n7|phase=check cost=1\n6|phase=report cost=1\n"), "{calls}");
    let _ = fs::remove_dir_all(&stage.root);
}

#[cfg(unix)]
#[test]
fn the_engine_reads_only_the_resumed_scans_own_usage_from_the_log() {
    let stage = kept_on_claude("resume-usage", FAILS_IN_HUNT);

    let report = scan_on_claude(&stage, &resuming(THEN_RUNS, "s1"));

    let sum = last_json(report.agent_log.as_deref().unwrap());
    assert_eq!(sum["total_cost_usd"], 4.0);
    assert_eq!(costs_of(&report), [("hunt".to_string(), vec![2.0]), ("check".into(), vec![1.0]), ("report".into(), vec![1.0])]);
    let _ = fs::remove_dir_all(&stage.root);
}

#[cfg(unix)]
#[test]
fn a_resume_with_no_money_left_in_the_pool_starts_no_phase_and_ends_with_the_cap_error() {
    let stage = claude_git_stage("resume-spent");
    let capped = |job: Job| Job { profile_cap_usd: Some(5.0), ..job };
    let first = scan_on_claude(&stage, &capped(phased_job(["phase=recon cost=5", "phase=hunt", "phase=check", "phase=report"])));
    assert_eq!(first.state, "failed");
    fs::remove_file(stage.work.join("calls.txt")).unwrap();

    let report = scan_on_claude(&stage, &capped(resuming(THEN_RUNS, "s1")));

    assert_eq!(report.state, "failed");
    let said = report.error.unwrap();
    assert!(said.contains("cap was reached") && said.contains("$5") && said.contains("hunt phase"), "{said}");
    assert_eq!(claude_calls(&stage), "");
    let _ = fs::remove_dir_all(&stage.root);
}

#[cfg(unix)]
#[test]
fn the_money_of_every_earlier_attempt_in_a_chain_leaves_the_pool() {
    let stage = kept_on_claude("resume-chain", FAILS_IN_HUNT);
    let second = scan_on_claude(&stage, &resuming(["phase=recon", "phase=hunt cost=2", "phase=check stop=crash", "phase=report"], "s1"));
    assert_eq!(second.state, "failed");
    fs::remove_file(stage.work.join("calls.txt")).unwrap();
    let third = Job { scan_id: "s3".into(), resumes_scan_id: Some("s2".into()), ..resuming(THEN_RUNS, "s2") };

    let report = scan_on_claude(&stage, &third);

    assert_eq!(report.state, "succeeded", "{:?}", report.error);
    assert!(claude_calls(&stage).starts_with("7|phase=check cost=1"), "{}", claude_calls(&stage));
    let _ = fs::remove_dir_all(&stage.root);
}
