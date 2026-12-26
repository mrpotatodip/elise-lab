use super::answer::Refusals;
use super::candidates::keep_candidates;
use super::early_check::EarlyChecks;
use super::files::{agent_text, LIVE_FINDINGS_FILE};
use super::hunt::{HUNT, HUNTER_MINUTES, SHARE_KEPT_FOR_CHECK};
use super::hunt_answer::{more_code_asked, read_hunt_answer};
use super::hunter_prompt::{text_fits_prompt, FirstLookCode, Hunt, HunterSkill, Hunting, HUNT_ANSWER, HUNT_FROM_PROMPT_ANSWER};
use super::phases::Halt;
use super::recon::recon_phase;
use super::runner_phase::{write_out, Ids, RunnerPhase};
use super::runs::{Ask, Turn};
use super::spend::{money, Spent};
use crate::code_marks::{find_marks, Mark};
use crate::hunt_packs::place_pack;
use crate::live;
use crate::repo_files::{list_files, RepoFile};
use crate::repo_index::{in_scope, REPO_INDEX_FILE};
use crate::routes::{list_routes, Route};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

pub(super) const FIRST_LOOK_FILE: &str = "first-look.json";
const KIND: &str = "first-look";
const MOST_PLACES: usize = 6;
const CLASSES: [&str; 5] = ["Injection", "Access control", "Resource and file handling", "Cryptography and secrets", "Business logic"];
const CLASS_PREFIX: &str = "ATTACK-CLASSES.md#";
const FILE_PLACE: &str = "marked code";

#[derive(Debug, Clone, PartialEq)]
struct Spot {
    surface: String,
    file: String,
    package: String,
    marks: usize,
    writes: bool,
}

fn is_plain(text: &str) -> bool {
    text.chars().all(|c| c == ' ' || c.is_ascii_graphic())
}

fn rank(routes: &[Route], marks: &[Mark]) -> Vec<Spot> {
    let marks_in = |file: &str| marks.iter().filter(|mark| mark.file == file).count();
    let mut spots: Vec<Spot> = routes
        .iter()
        .map(|route| Spot {
            surface: route.surface(),
            file: route.file.clone(),
            package: route.package.clone(),
            marks: marks_in(&route.file),
            writes: !matches!(route.method.as_str(), "GET" | "HEAD" | "OPTIONS"),
        })
        .collect();
    let routed: BTreeSet<&str> = routes.iter().map(|route| route.file.as_str()).collect();
    let loose: BTreeSet<&str> =
        marks.iter().map(|mark| mark.file.as_str()).filter(|file| !routed.contains(file) && is_plain(file)).collect();
    for file in loose {
        let package = file.rsplit_once('/').map_or(".", |(folder, _)| folder).to_string();
        spots.push(Spot { surface: format!("{file}#{FILE_PLACE}"), file: file.to_string(), package, marks: marks_in(file), writes: false });
    }
    spots.sort_by(|a, b| b.marks.cmp(&a.marks).then(b.writes.cmp(&a.writes)).then_with(|| a.surface.cmp(&b.surface)));
    let mut files = BTreeSet::new();
    let (firsts, rest): (Vec<Spot>, Vec<Spot>) = spots.into_iter().partition(|spot| files.insert(spot.file.clone()));
    firsts.into_iter().chain(rest).take(MOST_PLACES).collect()
}

fn encoded(text: &str) -> String {
    text.bytes()
        .map(
            |byte| {
                if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
                    (byte as char).to_string()
                } else {
                    format!("%{byte:02X}")
                }
            },
        )
        .collect()
}

fn unit_of(spot: &Spot, class: &str) -> Value {
    let attack_class = format!("{CLASS_PREFIX}{class}");
    let refs = [&spot.surface, &spot.surface, &spot.package, &attack_class];
    let id: Vec<String> = refs.iter().map(|text| encoded(text)).collect();
    json!({
        "coverage_id": id.join("::"),
        "canonical_refs": { "surface": spot.surface, "boundary": spot.surface, "subsystem": spot.package, "attack_class": attack_class },
        "surface": spot.surface, "boundary": spot.surface, "subsystem": spot.package, "attack_class": attack_class,
        "starting_paths": [spot.file], "ordinary_attack_class_block": attack_class, "selected_companion_blocks": [],
        "excluded_blocks": [], "prior_status": "none", "attempts": [], "wave": 1, "status": "planned", "agent_id": null,
        "reviewed_paths": [], "local_checks": [], "result_fingerprints": [], "unresolved": []
    })
}

#[derive(Clone)]
struct Chosen {
    spot: Spot,
    pack: String,
}

fn choose(repo: &Path, scope: &[String]) -> std::io::Result<Vec<Chosen>> {
    let routes = list_routes(repo, scope)?;
    let files: Vec<RepoFile> = list_files(repo)?.files.into_iter().filter(|file| scope.is_empty() || in_scope(&file.path, scope)).collect();
    let found = find_marks(repo, &files);
    let chosen = rank(&routes, &found.marks)
        .into_iter()
        .map(|spot| Chosen { pack: place_pack(repo, &files, &found.marks, &[spot.file.as_str()]), spot })
        .collect();
    Ok(chosen)
}

#[derive(Clone)]
struct Looked {
    chosen: Chosen,
    units: Vec<(String, Value)>,
    from_prompt: bool,
}

impl Looked {
    fn named(&self) -> Vec<(String, String)> {
        self.units.iter().map(|(short, unit)| (short.clone(), unit["coverage_id"].as_str().unwrap_or_default().to_string())).collect()
    }
}

struct Looks<'a> {
    phase: &'a RunnerPhase<'a>,
    skill: &'a HunterSkill,
    index: &'a str,
    asked: HashMap<String, Looked>,
}

impl Looks<'_> {
    fn ask(&mut self, runs: &mut super::runs::AgentRuns<'_>, ids: &mut Ids, looked: Looked, hunting: Hunting) {
        let mut job = json!({ "kind": KIND, "surface": looked.chosen.spot.surface, "classes": CLASSES });
        match &hunting {
            Hunting::FromPrompt => job["from_prompt"] = json!(true),
            Hunting::WithFiles { reason: Some(_) } => job["more_code"] = json!(true),
            Hunting::WithFiles { reason: None } => {}
        }
        let key = runs.kept_key(&job).unwrap_or_else(|| ids.take(KIND));
        let why_open = HashMap::new();
        let prompt = Hunt {
            skill: self.skill,
            job: self.phase.job,
            work: self.phase.work,
            agent_id: &key,
            group: 0,
            units: &looked.units,
            why_open: &why_open,
            hunting: &hunting,
            first_look: Some(FirstLookCode { code: &looked.chosen.pack, index: self.index }),
        }
        .prompt();
        let (schema, files) = if looked.from_prompt { (HUNT_FROM_PROMPT_ANSWER, false) } else { (HUNT_ANSWER, true) };
        self.asked.insert(key.clone(), looked);
        runs.ask(Ask { key, job, prompt, schema, files });
    }
}

async fn look(phase: RunnerPhase<'_>, spent: &mut Spent, chosen: Vec<Chosen>) -> Result<Ids, Halt> {
    let pushing = live::follow(&phase.work.join("out").join(LIVE_FINDINGS_FILE));
    let looked = look_at(phase, spent, chosen).await;
    if let Some(pushing) = pushing {
        pushing.finish().await;
    }
    looked
}

async fn look_at(phase: RunnerPhase<'_>, spent: &mut Spent, chosen: Vec<Chosen>) -> Result<Ids, Halt> {
    let mut ids = Ids::unused_in(&[]);
    let skill = HunterSkill::read(&phase.tools.skills.join("security-audit"))?;
    let index = agent_text(&phase.work.join("out").join(REPO_INDEX_FILE)).unwrap_or_default();
    let mut runs = phase.runs(HUNT, money(phase.cap * (1.0 - SHARE_KEPT_FOR_CHECK)), HUNTER_MINUTES);
    runs.spends_apart();
    ids.reserve(runs.kept_keys());
    let mut early = EarlyChecks::new(&phase, spent);
    let mut looks = Looks { phase: &phase, skill: &skill, index: &index, asked: HashMap::new() };
    for chosen in chosen {
        let units: Vec<(String, Value)> =
            CLASSES.iter().enumerate().map(|(at, class)| (format!("u{}", at + 1), unit_of(&chosen.spot, class))).collect();
        let from_prompt = text_fits_prompt(&chosen.pack);
        let hunting = if from_prompt { Hunting::FromPrompt } else { Hunting::WithFiles { reason: None } };
        looks.ask(&mut runs, &mut ids, Looked { chosen, units, from_prompt }, hunting);
    }
    let mut results: Vec<Value> = Vec::new();
    let ended = loop {
        let turn = match early.next_turn(&phase, &mut runs, spent).await {
            Ok(Some(turn)) => turn,
            Ok(None) => break Ok(()),
            Err(Halt::Limit { .. }) => break Ok(()),
            Err(halt) => break Err(halt),
        };
        let Turn::Answered(reply) = turn else { continue };
        let Some(looked) = looks.asked.get(reply.key()).cloned() else { continue };
        if let Some(more) = looked.from_prompt.then(|| more_code_asked(&reply.answer)).flatten() {
            match more {
                Ok(reason) => {
                    runs.keep(&reply)?;
                    looks.ask(&mut runs, &mut ids, Looked { from_prompt: false, ..looked }, Hunting::WithFiles { reason: Some(reason) });
                }
                Err(why) => runs.refuse(reply, why),
            }
            continue;
        }
        let units: Vec<Value> = looked.units.iter().map(|(_, unit)| unit.clone()).collect();
        let refusals = Refusals::new(reply.may_keep_part());
        let hunted = match read_hunt_answer(&phase.work.join("repo"), reply.key(), &looked.named(), &units, &reply.answer, refusals) {
            Ok(hunted) => hunted,
            Err(why) => {
                runs.refuse(reply, why);
                continue;
            }
        };
        runs.keep(&reply)?;
        let found = hunted.candidates.clone();
        keep_candidates(phase.work, hunted.candidates)?;
        results
            .extend(hunted.ledger.into_iter().filter(|unit| matches!(unit["status"].as_str(), Some("covered" | "candidate" | "blocked"))));
        write_out(phase.work, FIRST_LOOK_FILE, &Value::Array(results.clone()))?;
        early.start(&phase, &mut ids, &found, &results);
    };
    let finished = early.finish(&phase).await;
    spent.absorb(early.into_spent());
    runs.publish(spent);
    ended.or_else(|halt| if matches!(halt, Halt::Limit { .. }) { Ok(()) } else { Err(halt) })?;
    finished.or_else(|halt| if matches!(halt, Halt::Limit { .. }) { Ok(()) } else { Err(halt) })?;
    Ok(ids)
}

pub(super) async fn recon_and_first_look(recon: RunnerPhase<'_>, hunt_minutes: u64, spent: &mut Spent) -> Result<Option<Ids>, Halt> {
    let (repo, scope) = (recon.work.join("repo"), recon.job.scope_paths.clone());
    let chosen = match recon.job.diff_base {
        Some(_) => Vec::new(),
        None => tokio::task::spawn_blocking(move || choose(&repo, &scope)).await.ok().and_then(Result::ok).unwrap_or_default(),
    };
    if chosen.is_empty() {
        return recon_phase(recon, spent, true).await.map(|()| None);
    }
    let hunting = RunnerPhase { minutes: hunt_minutes, ..recon };
    let mut own = Spent::default();
    own.before = spent.before;
    let (mapped, looked) = {
        let first = look(hunting, &mut own, chosen);
        tokio::pin!(first);
        let mapping = recon_phase(recon, spent, false);
        tokio::pin!(mapping);
        let mut looked = None;
        let mapped = loop {
            tokio::select! {
                biased;
                mapped = &mut mapping => break mapped,
                done = &mut first, if looked.is_none() => looked = Some(done),
            }
        };
        match (mapped.is_ok(), looked) {
            (false, _) => (mapped, None),
            (true, Some(done)) => (mapped, Some(done)),
            (true, None) => (mapped, Some((&mut first).await)),
        }
    };
    spent.absorb(own);
    mapped?;
    looked.transpose()
}

pub(super) fn read(work: &Path) -> Vec<Value> {
    agent_text(&work.join("out").join(FIRST_LOOK_FILE)).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

fn holds(unit: &Value, fingerprint: &str) -> bool {
    unit["result_fingerprints"].as_array().into_iter().flatten().any(|held| held == fingerprint)
}

pub(super) fn apply(ledger: &mut Vec<Value>, results: &[Value]) -> bool {
    let mut changed = false;
    for done in results {
        let by_file = done["surface"].as_str().is_some_and(|surface| surface.ends_with(&format!("#{FILE_PLACE}")));
        let same = |unit: &Value| {
            unit["status"] == "planned"
                && unit["attack_class"] == done["attack_class"]
                && (unit["surface"] == done["surface"] || (by_file && unit["starting_paths"] == done["starting_paths"]))
        };
        for unit in ledger.iter_mut().filter(|unit| same(unit)) {
            for field in ["status", "agent_id", "reviewed_paths", "local_checks", "result_fingerprints", "unresolved", "hardening"] {
                if !done[field].is_null() {
                    unit[field] = done[field].clone();
                }
            }
            changed = true;
        }
    }
    let mut missing: BTreeMap<String, &Value> = BTreeMap::new();
    for done in results.iter().filter(|done| done["status"] == "candidate") {
        let prints = done["result_fingerprints"].as_array().into_iter().flatten().filter_map(Value::as_str);
        let unheld = prints.into_iter().any(|print| !ledger.iter().any(|unit| holds(unit, print)));
        let known = ledger.iter().any(|unit| unit["coverage_id"] == done["coverage_id"]);
        if unheld && !known {
            missing.insert(done["coverage_id"].as_str().unwrap_or_default().to_string(), done);
        }
    }
    for done in missing.into_values() {
        ledger.push(done.clone());
        changed = true;
    }
    ledger.sort_by(|a, b| a["coverage_id"].as_str().cmp(&b["coverage_id"].as_str()));
    changed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::routes::Framework;

    fn route(file: &str, method: &str, path: &str) -> Route {
        Route {
            framework: Framework::Hono,
            method: method.to_string(),
            path: path.to_string(),
            file: file.to_string(),
            package: ".".to_string(),
            line: 1,
        }
    }

    fn mark(file: &str) -> Mark {
        Mark { file: file.to_string(), line: 1, rule: "runs text as code" }
    }

    #[test]
    fn at_most_six_places_are_chosen_the_marked_and_writing_ones_first_and_the_same_code_gives_the_same_order() {
        let routes: Vec<Route> = (0..8).map(|n| route(&format!("src/r{n}.ts"), if n == 5 { "POST" } else { "GET" }, "/x")).collect();
        let marks = [mark("src/r7.ts"), mark("src/r7.ts"), mark("src/r6.ts"), mark("lib/loose.ts")];

        let first = rank(&routes, &marks);
        let mut backwards = routes.clone();
        backwards.reverse();
        let again = rank(&backwards, &marks);

        let files: Vec<&str> = first.iter().map(|spot| spot.file.as_str()).collect();
        assert_eq!(files, ["src/r7.ts", "lib/loose.ts", "src/r6.ts", "src/r5.ts", "src/r0.ts", "src/r1.ts"]);
        assert_eq!(first, again);
        assert_eq!(first[1].surface, "lib/loose.ts#marked code");
    }

    #[test]
    fn a_second_route_of_one_file_comes_after_every_other_file_has_a_place() {
        let mut routes: Vec<Route> = (0..4).map(|n| route("src/big.ts", "GET", &format!("/r{n}"))).collect();
        routes.extend([route("src/b.ts", "GET", "/b"), route("src/c.ts", "GET", "/c")]);
        let marks = [mark("src/big.ts"), mark("src/big.ts"), mark("src/big.ts"), mark("src/b.ts"), mark("lib/loose.ts")];

        let files: Vec<String> = rank(&routes, &marks).into_iter().map(|spot| spot.file).collect();

        assert_eq!(files, ["src/big.ts", "lib/loose.ts", "src/b.ts", "src/c.ts", "src/big.ts", "src/big.ts"]);
    }

    #[test]
    fn a_repo_with_no_route_and_no_mark_has_no_place() {
        assert!(rank(&[], &[]).is_empty());
    }
}
