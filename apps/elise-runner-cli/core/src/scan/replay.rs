use super::agent::{Agent, NotReady, Readiness};
use super::audit::prepare;
use super::candidates::candidates;
use super::check::check_saved_candidates;
use super::checks::ledger_values;
use super::claude_code::ClaudeCode;
use super::control::Stop;
use super::hub::Hub;
use super::job::Job;
use super::phases::{phase_minute, Halt, PHASES, VALIDATED_AFTER};
use super::runner_phase::RunnerPhase;
use super::saved::{copy_without_following_links, only_for_the_person};
use super::spend::Spent;
use super::tools::Tools;
use serde_json::json;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

const OUT_FILES: [&str; 3] = ["hunt-candidates.json", "coverage-ledger.json", "architecture.md"];
const ROOT_FILES: [&str; 2] = ["repo.sha", "prior-findings.json"];

pub struct Replay<'a> {
    pub set: &'a Path,
    pub model: &'a str,
    pub rounds: usize,
    pub max_usd: f64,
}

pub struct Replayed {
    pub rounds: Vec<BTreeMap<String, String>>,
    pub spent_usd: f64,
    pub stopped: Option<String>,
}

pub fn saved_candidates(set: &Path) -> Result<Vec<String>, String> {
    if !set.join("repo").is_dir() {
        return Err(format!("{} has no repo folder with the source in it.", set.display()));
    }
    let ledger = ledger_values(set);
    if ledger.is_empty() {
        return Err(format!("{} has no out/coverage-ledger.json.", set.display()));
    }
    let found: Vec<String> = candidates(set, &ledger).into_keys().collect();
    if found.is_empty() {
        return Err(format!("{} holds no candidate.", set.display()));
    }
    Ok(found)
}

pub async fn replay(replay: &Replay<'_>, tools: &Tools) -> Replayed {
    if let Err(why) = super::chosen_agent::refuse_opencode_for("A replay", replay.model) {
        return Replayed { rounds: Vec::new(), spent_usd: 0.0, stopped: Some(why) };
    }
    replay_with(tools, &ClaudeCode::new(tools), replay, &Stop::never()).await
}

pub(super) async fn replay_with(tools: &Tools, agent: &dyn Agent, replay: &Replay<'_>, stop: &Stop) -> Replayed {
    let mut done = Replayed { rounds: Vec::new(), spent_usd: 0.0, stopped: None };
    let ready = agent.ready(Readiness { answers_in_a_schema: true, check_sign_in: true }, stop).await;
    if let Err(why) = ready.map_err(NotReady::message) {
        done.stopped = Some(why);
        return done;
    }
    for round in 0..replay.rounds {
        let pool = (replay.max_usd - done.spent_usd).max(0.0) / (replay.rounds - round) as f64;
        let mut spent = Spent::default();
        let checked = check_once(tools, agent, replay, round, pool, &mut spent, stop).await;
        done.spent_usd += spent.used();
        match checked {
            Ok(statuses) => done.rounds.push(statuses),
            Err(why) => {
                done.stopped = Some(why);
                break;
            }
        }
    }
    done
}

async fn check_once(
    tools: &Tools,
    agent: &dyn Agent,
    replay: &Replay<'_>,
    round: usize,
    pool: f64,
    spent: &mut Spent,
    stop: &Stop,
) -> Result<BTreeMap<String, String>, String> {
    let id = uuid::Uuid::new_v4();
    let work = std::env::temp_dir().join(format!("elise-replay-{id}"));
    let job: Job = serde_json::from_value(json!({
        "scanId": format!("replay-{round}"), "repo": "replay", "ref": null, "skill": "full", "model": replay.model,
        "maxBudgetUsd": pool, "prompt": "", "priorsJson": ""
    }))
    .map_err(|e| format!("Could not describe the replay: {e}"))?;
    copy_set(replay.set, &work).map_err(|e| format!("Could not copy the saved set: {e}"))?;
    let checked = async {
        prepare(agent, &job, &work)?;
        let hub = Hub::new();
        let phase = RunnerPhase {
            hub: &hub,
            tools,
            agent,
            job: &job,
            work: &work,
            minute: phase_minute(),
            minutes: PHASES.iter().find(|(name, _)| *name == VALIDATED_AFTER).map_or(0, |(_, minutes)| *minutes),
            cap: pool,
            stop,
            on_event: &|_| {},
        };
        check_saved_candidates(&phase, spent).await.map_err(|halt| match halt {
            Halt::Failed(why) => why,
            Halt::Limit { message, .. } => message,
        })
    }
    .await;
    match checked {
        Ok(statuses) => {
            let _ = fs::remove_dir_all(&work);
            Ok(statuses)
        }
        Err(why) => Err(format!("{why} The round's work folder is kept at {}.", work.display())),
    }
}

fn copy_set(set: &Path, work: &Path) -> std::io::Result<()> {
    fs::create_dir_all(work.join("out"))?;
    only_for_the_person(work)?;
    copy_without_following_links(&set.join("repo"), &work.join("repo"))?;
    let out = OUT_FILES.map(|name| format!("out/{name}"));
    for name in out.iter().map(String::as_str).chain(ROOT_FILES) {
        if set.join(name).is_file() {
            fs::copy(set.join(name), work.join(name))?;
        }
    }
    Ok(())
}
