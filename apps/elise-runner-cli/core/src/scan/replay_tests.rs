use super::agent::{AgentOutcome, AgentRun, End, Usage};
use super::control::Stop;
use super::fake_agent::FakeAgent;
use super::replay::{replay_with, saved_candidates, Replay};
use super::tools::Tools;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

struct Saved(PathBuf);

impl Drop for Saved {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn saved(name: &str) -> Saved {
    let set = std::env::temp_dir().join(format!("elise-replay-test-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&set);
    fs::create_dir_all(set.join("out")).unwrap();
    fs::create_dir_all(set.join("repo/src")).unwrap();
    fs::write(set.join("repo/src/upload.ts"), "line\n".repeat(12)).unwrap();
    fs::write(set.join("repo.sha"), "abc1234\n").unwrap();
    let candidates = json!([{ "fingerprint": "fp-kept", "title": "made up" }, { "fingerprint": "fp-flips", "title": "made up" }]);
    fs::write(set.join("out/hunt-candidates.json"), candidates.to_string()).unwrap();
    let unit = json!({
        "coverage_id": "u1", "surface": "upload", "boundary": "visitor to disk", "attack_class": "injection",
        "starting_paths": ["src/upload.ts"], "reviewed_paths": ["src/upload.ts"], "status": "candidate",
        "agent_id": "hunter-1", "result_fingerprints": ["fp-kept", "fp-flips"], "local_checks": [], "unresolved": []
    });
    fs::write(set.join("out/coverage-ledger.json"), json!([unit]).to_string()).unwrap();
    Saved(set)
}

fn rejected(fingerprint: &str) -> Value {
    json!({
        "verdict": "rejected", "fingerprint": fingerprint, "title": "made up", "description": "made up",
        "claimed_root_cause": "made up", "reason": "made up",
        "trace": [{"kind": "sink", "file":"src/upload.ts", "line": 9, "scope": "upload", "description": "the write"}],
        "evidence": [{"file": "src/upload.ts", "line": 1, "description": "a check"}]
    })
}

fn needs_validation(fingerprint: &str) -> Value {
    let mut record = rejected(fingerprint);
    let fields = record.as_object_mut().unwrap();
    fields.remove("reason");
    fields.insert("verdict".into(), json!("needs_validation"));
    fields["trace"][0]["label"] = json!("File is saved to disk");
    fields.insert("blocker".into(), json!("deployment_config"));
    fields.insert("blockers".into(), json!(["The server setting is not in the code."]));
    fields.insert("validation_plan".into(), json!({ "deployment": "Ask the owner to read the storage setting." }));
    fields.insert(
        "plain".into(),
        json!({
            "summary": "Uploads might not be limited to pictures.", "who": "Any visitor to the site",
            "what_happens": "A visitor might store files that are not pictures.",
            "check": "Ask whoever runs the server whether it limits what files can be saved."
        }),
    );
    record
}

fn facts_of(record: &Value) -> Value {
    let place = json!({"file": "src/upload.ts", "line": 1, "quote": "line"});
    let (entry, reach) = if record["verdict"] == "rejected" { (Value::Null, Value::Null) } else { (place.clone(), place) };
    let missing = record["blocker"].as_str().map(|blocker| json!({"blocker": blocker, "what": "not in the code"}));
    json!({"entry": entry, "reach": reach, "guard": {"looked_for": "a check", "found": null}, "missing": missing})
}

fn answer(run: &AgentRun<'_>, record: Value) -> AgentOutcome {
    AgentOutcome {
        end: End::Done,
        answer: Some(json!({ "facts": facts_of(&record), "record": record })),
        usage: Some(Usage { cost_usd: Some(0.25), ..Usage::default() }),
        may_have_spent: true,
        log: run.work.join(format!("{}.log", run.name)),
    }
}

fn tools() -> Tools {
    let tools = Tools::locate(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../elise-engine-api/skills"));
    assert!(tools.node.is_some(), "node must be installed");
    tools
}

#[test]
fn every_round_checks_the_saved_candidates_again_and_searches_for_nothing_new() {
    let set = saved("rounds");
    let flips = AtomicUsize::new(0);
    let agent = FakeAgent::new(move |run| {
        if run.prompt.contains("Candidate fingerprint: fp-kept") {
            return answer(run, rejected("fp-kept"));
        }
        let round = flips.fetch_add(1, Ordering::SeqCst);
        answer(run, if round == 1 { needs_validation("fp-flips") } else { rejected("fp-flips") })
    });
    let replay = Replay { set: &set.0, model: "made-up-model", rounds: 3, max_usd: 9.0 };
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();

    let done = runtime.block_on(replay_with(&tools(), &agent, &replay, &Stop::never()));

    assert_eq!(done.stopped, None);
    let statuses = |fingerprint: &str| done.rounds.iter().map(|round| round[fingerprint].clone()).collect::<Vec<_>>();
    assert_eq!(statuses("fp-kept"), ["rejected", "rejected", "rejected"]);
    assert_eq!(statuses("fp-flips"), ["rejected", "needs_validation", "rejected"]);
    assert_eq!(agent.asked().len(), 6);
    assert_eq!(done.spent_usd, 1.5);
    assert!(agent.asked().iter().all(|asked| asked.name.contains("checker")));
    assert!(!set.0.join("out/findings.json").exists(), "the saved set was written to");
}

#[test]
fn a_replay_never_spends_more_than_its_limit() {
    let set = saved("limit");
    let agent = FakeAgent::new(|run| {
        let fingerprint = if run.prompt.contains("Candidate fingerprint: fp-kept") { "fp-kept" } else { "fp-flips" };
        AgentOutcome { usage: Some(Usage { cost_usd: Some(run.budget_usd), ..Usage::default() }), ..answer(run, rejected(fingerprint)) }
    });
    let replay = Replay { set: &set.0, model: "made-up-model", rounds: 4, max_usd: 2.0 };
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();

    let done = runtime.block_on(replay_with(&tools(), &agent, &replay, &Stop::never()));

    assert!(done.spent_usd > 0.0 && done.spent_usd <= 2.0, "{}", done.spent_usd);
    assert!(agent.asked().iter().map(|asked| asked.budget_usd).sum::<f64>() <= 2.0);
}

#[test]
fn the_saved_candidates_are_counted_before_anything_runs() {
    let set = saved("count");

    assert_eq!(saved_candidates(&set.0).unwrap(), ["fp-flips", "fp-kept"]);
}
