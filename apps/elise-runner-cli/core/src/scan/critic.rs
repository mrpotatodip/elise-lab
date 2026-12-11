use super::answer::{distinct, from_the_root, in_repo, Refusals};
use super::candidates::candidates;
use super::files::agent_text;
use super::job::{Job, Profile};
use super::runner_phase::MONEY;
use super::runner_phase::{listed, short};
use super::skill_text::{between, companion_list, core_principles, more_block_names, part, read_file, without_more_blocks, RUNNER_RULES};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub(super) const CRITIC_ANSWER: &str = r#"{"type":"object","properties":{"missing_units":{"type":"array","items":{"type":"object"}},"reassign_ids":{"type":"array","items":{"type":"string"}},"reassign_reasons":{"type":"object"},"resolved_prior_leads":{"type":"array","items":{"type":"string"}},"stop":{"type":"boolean"}},"required":["missing_units","reassign_ids"]}"#;

pub(super) const QUICK_FINAL_CRITIC: &str = "quick_profile_final_critic";
const STANDARD_LAST_CRITIC: &str = "standard_profile_last_critic";
const CRITIC_GAP: &str = "coverage_critic_gap";
const QUICK_SUBSYSTEM: &str = "profile/quick/all-in-scope-subsystems";
const CLASS_PREFIX: &str = "ATTACK-CLASSES.md#";
const REOPENABLE: [&str; 3] = ["blocked", "covered", "candidate"];

const SHOWN_FIELDS: [&str; 13] = [
    "surface",
    "boundary",
    "subsystem",
    "attack_class",
    "lifecycle",
    "starting_paths",
    "selected_companion_blocks",
    "excluded_blocks",
    "prior_status",
    "status",
    "reviewed_paths",
    "result_fingerprints",
    "unresolved",
];

const ANSWER_RULES: &str = "Everything you list in \"missing_units\" and \"reassign_ids\" counts as accepted work, so list only real gaps and give two empty lists when there is none. In \"reassign_ids\" use the short coverage_id of the ledger below, and give each one its source-backed reason in \"reassign_reasons\", like {\"u3\":\"<what the earlier review did not close>\"}. Write every attack_class as \"ATTACK-CLASSES.md#<class>\" or \"<companion file>#<class>\", and every starting path from the repository's root.";

pub(super) fn is_critic_gap(unresolved: &str) -> bool {
    unresolved.starts_with(CRITIC_GAP)
}

pub(super) fn deferral(profile: Profile, earlier_passes: usize) -> Option<&'static str> {
    match profile {
        Profile::Quick => Some(QUICK_FINAL_CRITIC),
        Profile::Deep => None,
        Profile::Standard => (earlier_passes > 0).then_some(STANDARD_LAST_CRITIC),
    }
}

pub(super) struct CriticSkill {
    principles: String,
    rules: String,
    classes: String,
    more_blocks: Vec<String>,
    folder: PathBuf,
}

impl CriticSkill {
    pub(super) fn read(folder: &Path) -> Result<CriticSkill, String> {
        let (main, hunting) = (read_file(folder, "SKILL.md")?, read_file(folder, "HUNTING.md")?);
        Ok(CriticSkill {
            principles: core_principles(&main)?,
            rules: part(between(&hunting, "## Coverage-critic waves", "The parent rejects proposed units"), "coverage critic rules")?,
            classes: without_more_blocks(&read_file(folder, "ATTACK-CLASSES.md")?),
            more_blocks: more_block_names(folder),
            folder: folder.to_path_buf(),
        })
    }
}

pub(super) struct Critic<'a> {
    pub(super) skill: &'a CriticSkill,
    pub(super) job: &'a Job,
    pub(super) work: &'a Path,
    pub(super) wave: u64,
    pub(super) ledger: &'a [Value],
    pub(super) uncovered: &'a [Value],
}

fn short_id(at: usize) -> String {
    format!("u{}", at + 1)
}

fn shown(at: usize, unit: &Value) -> String {
    let mut line = json!({ "coverage_id": short_id(at) });
    for field in SHOWN_FIELDS.into_iter().filter(|field| !unit[*field].is_null()) {
        line[field] = unit[field].clone();
    }
    let checked: Vec<&Value> = unit["local_checks"].as_array().into_iter().flatten().map(|check| &check["invariant"]).collect();
    line["checked"] = json!(checked);
    line.to_string()
}

fn lines(values: impl Iterator<Item = String>) -> String {
    let lines: Vec<String> = values.collect();
    if lines.is_empty() {
        "None.".to_string()
    } else {
        lines.join("\n")
    }
}

impl Critic<'_> {
    pub(super) fn prompt(&self) -> String {
        let (skill, out) = (self.skill, self.work.join("out"));
        let profile = self.job.profile().name();
        let mut parts = vec![format!(
            "You are the coverage critic of a security audit.\nProfile: {profile}\nYou are a fresh agent: you neither mapped nor hunted this repository. You propose coverage, not findings."
        )];
        parts.push(RUNNER_RULES.to_string());
        if !self.job.scope_paths.is_empty() {
            parts.push(format!(
                "This audit covers only these folders: {}. Still name a gap you notice outside them: the app records it as out of scope.",
                self.job.scope_paths.join(", ")
            ));
        }
        parts.push(skill.principles.clone());
        if let Some(architecture) = agent_text(&out.join("architecture.md")) {
            parts.push(format!("The architecture notes of this audit:\n{}", architecture.trim()));
        }
        parts.push(skill.classes.clone());
        parts.push(format!("The companion files and when each applies:\n\n{}", companion_list(&skill.folder).join("\n\n")));
        if let Some(open) = agent_text(&out.join("open-problems.json")) {
            parts.push(format!("Problems earlier audits of this branch found that are still open:\n{}", open.trim()));
        }
        if let Some(decided) = agent_text(&out.join("decided-problems.json")) {
            parts.push(format!("Problems a person already decided about on this branch:\n{}", decided.trim()));
        }
        parts.push(skill.rules.clone());
        parts.push(ANSWER_RULES.to_string());
        parts.push(format!("You run after hunter wave {}.", self.wave));
        parts.push(format!(
            "The coverage ledger, one unit on each line:\n{}",
            lines(self.ledger.iter().enumerate().map(|(at, unit)| shown(at, unit)))
        ));
        let found = candidates(self.work, self.ledger).into_iter().map(|(fingerprint, records)| {
            let record = records.first().cloned().unwrap_or_default();
            json!({ "fingerprint": fingerprint, "title": record["title"], "proposed_verdict": record["proposed_verdict"] }).to_string()
        });
        parts.push(format!("Candidates found so far. None is checked yet:\n{}", lines(found)));
        parts.push(format!(
            "Areas the hunters of the last wave named as covered by no unit. Judge each one yourself against the code:\n{}",
            lines(self.uncovered.iter().map(Value::to_string))
        ));
        parts.join("\n\n")
    }
}

pub(super) struct Reviewed {
    pub(super) ledger: Vec<Value>,
    pub(super) accepted: usize,
    pub(super) converged: bool,
    pub(super) queued: HashMap<String, String>,
    pub(super) refused: Vec<String>,
}

pub(super) struct Review<'a> {
    pub(super) skill: &'a CriticSkill,
    pub(super) job: &'a Job,
    pub(super) repo: &'a Path,
    pub(super) wave: u64,
    pub(super) deferral: Option<&'static str>,
}

fn encoded(reference: &str) -> String {
    reference
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => char::from(byte).to_string(),
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

fn inside(path: &str, folders: &[String]) -> bool {
    folders.iter().any(|folder| {
        let folder = from_the_root(folder);
        folder == "." || path.strip_prefix(folder).is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    })
}

impl Review<'_> {
    pub(super) fn read(&self, ledger: &[Value], answer: &Value, mut refusals: Refusals) -> Result<Reviewed, String> {
        let converged = self.deferral != Some(MONEY);
        let mut reviewed = Reviewed { ledger: ledger.to_vec(), accepted: 0, converged, queued: HashMap::new(), refused: Vec::new() };
        let reassigned = answer["reassign_ids"].as_array().ok_or("reassign_ids must be a list, empty when there is none")?;
        let missing = answer["missing_units"].as_array().ok_or("missing_units must be a list, empty when there is none")?;
        let mut ids = Vec::new();
        for id in reassigned {
            match id.as_str() {
                Some(id) => ids.push(id.to_string()),
                None => refusals.refuse("reassign_ids must hold coverage_id texts".to_string())?,
            }
        }
        for id in distinct(ids.into_iter()) {
            let why = short(answer["reassign_reasons"][&id].as_str().unwrap_or_default());
            match (0..ledger.len()).find(|at| short_id(*at) == id) {
                None => refusals.refuse(format!("{id} is no coverage_id of the ledger you were given"))?,
                Some(_) if why.is_empty() => refusals.refuse(format!("reassign_reasons needs a source-backed reason for {id}"))?,
                Some(at) => self.reopen(&mut reviewed, at, why),
            }
        }
        for (at, proposed) in missing.iter().enumerate() {
            if let Err(why) = self.add(&mut reviewed, proposed) {
                refusals.refuse(format!("missing_units[{at}]: {why}"))?;
            }
        }
        reviewed.ledger.sort_by(|a, b| a["coverage_id"].as_str().cmp(&b["coverage_id"].as_str()));
        reviewed.refused = refusals.list;
        Ok(reviewed)
    }

    fn reopen(&self, reviewed: &mut Reviewed, at: usize, why: String) {
        let unit = &mut reviewed.ledger[at];
        let Some(status) = unit["status"].as_str().filter(|status| REOPENABLE.contains(status)).map(str::to_string) else {
            return;
        };
        reviewed.accepted += 1;
        reviewed.converged = false;
        let held_for_its_candidate = self.deferral.filter(|_| status == "candidate");
        if let Some(deferral) = held_for_its_candidate {
            let mut unresolved: Vec<String> = listed(unit, "unresolved").map(str::to_string).collect();
            unresolved.push(short(&format!("{CRITIC_GAP} ({deferral}): {why}")));
            unit["unresolved"] = json!(distinct(unresolved.into_iter()));
            return;
        }
        let mut attempt = Map::new();
        for field in ["wave", "status", "agent_id", "reviewed_paths", "local_checks", "result_fingerprints", "unresolved"] {
            attempt.insert(field.to_string(), unit[field].clone());
        }
        attempt.insert("reassignment_reason".to_string(), why.clone().into());
        let mut attempts = unit["attempts"].as_array().cloned().unwrap_or_default();
        attempts.push(Value::Object(attempt));
        unit["attempts"] = Value::Array(attempts);
        unit["wave"] = json!(self.wave + 1);
        unit["agent_id"] = Value::Null;
        for field in ["reviewed_paths", "local_checks", "result_fingerprints"] {
            unit[field] = json!([]);
        }
        match self.deferral {
            Some(deferral) => {
                unit["status"] = json!("deferred");
                unit["unresolved"] = json!([deferral, why]);
            }
            None => {
                unit["status"] = json!("planned");
                unit["unresolved"] = json!([]);
                if let Some(id) = unit["coverage_id"].as_str() {
                    reviewed.queued.insert(id.to_string(), why);
                }
            }
        }
    }

    fn add(&self, reviewed: &mut Reviewed, proposed: &Value) -> Result<(), String> {
        let said = |field: &str| {
            Some(short(proposed[field].as_str().unwrap_or_default()))
                .filter(|text| !text.is_empty())
                .ok_or_else(|| format!("{field} must be text"))
        };
        let (surface, boundary, why) = (said("surface")?, said("boundary")?, said("reason")?);
        let subsystem = match self.job.profile() {
            Profile::Quick => QUICK_SUBSYSTEM.to_string(),
            _ => said("subsystem")?,
        };
        let mut class = said("attack_class")?;
        if !class.contains(".md#") {
            class = format!("{CLASS_PREFIX}{class}");
        }
        if self.skill.more_blocks.contains(&class) {
            return Err(format!(
                "{class} is a block of hints, never a unit's attack class. Name the ordinary class or companion class it belongs to."
            ));
        }
        let paths = distinct(
            listed(proposed, "starting_paths").map(from_the_root).filter(|path| in_repo(self.repo, path).is_some()).map(str::to_string),
        );
        if paths.is_empty() {
            return Err("starting_paths names no file or folder of the repository. Write paths from the repository's root.".to_string());
        }
        let ordinary = class.starts_with(CLASS_PREFIX).then(|| class.clone());
        let companions = distinct(
            ordinary
                .is_none()
                .then(|| class.clone())
                .into_iter()
                .chain(listed(proposed, "selected_companion_blocks").map(short))
                .filter(|block| !block.starts_with(CLASS_PREFIX)),
        );
        let mut excluded: Vec<Value> = Vec::new();
        for entry in proposed["excluded_blocks"].as_array().into_iter().flatten() {
            let (block, reason) = (short(entry["block"].as_str().unwrap_or_default()), short(entry["reason"].as_str().unwrap_or_default()));
            let known = companions.contains(&block) || excluded.iter().any(|known| known["block"] == block.as_str());
            if !block.is_empty() && !reason.is_empty() && !known {
                excluded.push(json!({ "block": block, "reason": reason }));
            }
        }
        let mut refs = json!({ "surface": surface, "boundary": boundary, "subsystem": subsystem, "attack_class": class });
        let mut order = vec![&surface, &boundary, &subsystem, &class];
        let deep = self.job.profile() == Profile::Deep;
        let lifecycle = Some(short(proposed["lifecycle"].as_str().unwrap_or_default())).filter(|text| deep && !text.is_empty());
        if let Some(lifecycle) = &lifecycle {
            refs["lifecycle"] = json!(lifecycle);
            order.push(lifecycle);
        }
        let id = order.iter().map(|reference| encoded(reference)).collect::<Vec<_>>().join("::");
        if reviewed.ledger.iter().any(|unit| unit["coverage_id"] == id.as_str()) {
            return Ok(());
        }
        let outside = !self.job.scope_paths.is_empty() && !paths.iter().any(|path| inside(path, &self.job.scope_paths));
        let (status, unresolved) = match (outside, self.deferral) {
            (true, _) => ("out_of_scope", json!([why])),
            (false, Some(deferral)) => ("deferred", json!([deferral, why])),
            (false, None) => ("planned", json!([])),
        };
        let mut unit = json!({
            "coverage_id": id, "canonical_refs": refs, "surface": surface, "boundary": boundary, "subsystem": subsystem,
            "attack_class": class, "starting_paths": paths, "ordinary_attack_class_block": ordinary,
            "selected_companion_blocks": companions, "excluded_blocks": excluded, "prior_status": "none", "attempts": [],
            "wave": self.wave + 1, "status": status, "agent_id": null, "reviewed_paths": [], "local_checks": [],
            "result_fingerprints": [], "unresolved": unresolved
        });
        if let Some(lifecycle) = lifecycle {
            unit["lifecycle"] = json!(lifecycle);
        }
        let repeats = reviewed
            .ledger
            .iter()
            .any(|known| known["status"] == "covered" && known["attack_class"] == class.as_str() && known["boundary"] == boundary.as_str());
        reviewed.ledger.push(unit);
        if !outside {
            reviewed.accepted += 1;
            reviewed.converged &= repeats;
            if self.deferral.is_none() {
                reviewed.queued.insert(id, why);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{assert_in_shared_start, bundled_skill_folder, full_job, shared_start, work_with_architecture_notes};
    use super::*;

    #[test]
    fn the_critics_rules_are_found_in_the_bundled_skill() {
        let skill = CriticSkill::read(&bundled_skill_folder()).unwrap();

        assert!(skill.rules.contains("\"missing_units\"") && skill.rules.contains("It proposes coverage, not findings."));
    }

    #[test]
    fn two_critic_prompts_of_one_scan_are_the_same_up_to_the_end_of_the_shared_part() {
        let skill = CriticSkill::read(&bundled_skill_folder()).unwrap();
        let job = full_job(Some(12.0), 50.0);
        let work = work_with_architecture_notes("critic-order");
        let (first, second) = (vec![json!({ "surface": "FIRST-SURFACE" })], vec![json!({ "surface": "SECOND-SURFACE" })]);
        let build = |wave, ledger: &[Value]| Critic { skill: &skill, job: &job, work: &work, wave, ledger, uncovered: &[] }.prompt();

        let (a, b) = (build(1, &first), build(2, &second));
        let _ = std::fs::remove_dir_all(&work);

        assert_in_shared_start(shared_start(&a, &b), &[&skill.rules, &skill.classes, &skill.principles, "ARCH NOTES"]);
    }

    fn deep_review(deferral: Option<&'static str>) -> Reviewed {
        let skill = CriticSkill::read(&bundled_skill_folder()).unwrap();
        let job = Job { profile: Some("deep".to_string()), ..full_job(None, 50.0) };
        let review = Review { skill: &skill, job: &job, repo: Path::new("."), wave: 1, deferral };
        review.read(&[], &json!({ "missing_units": [], "reassign_ids": [] }), Refusals::new(false)).unwrap()
    }

    #[test]
    fn an_empty_critic_pass_converges_unless_money_deferred_it() {
        assert!(deep_review(None).converged);
        assert!(!deep_review(Some(MONEY)).converged);
    }

    #[test]
    fn a_missing_unit_named_after_a_more_block_is_refused() {
        let skill = CriticSkill::read(&bundled_skill_folder()).unwrap();
        let job = Job { profile: Some("deep".to_string()), ..full_job(None, 50.0) };
        let review = Review { skill: &skill, job: &job, repo: Path::new("."), wave: 1, deferral: None };
        let unit = |class: &str| json!({ "surface": "s", "boundary": "b", "subsystem": "x", "reason": "r", "attack_class": class, "starting_paths": ["Cargo.toml"] });
        let answer = json!({
            "reassign_ids": [],
            "missing_units": [
                unit("ATTACK-CLASSES.md#More to check: API styles"),
                unit("CLIENT-SIDE.md#Sanitizer output re-interpretation"),
                unit("ATTACK-CLASSES.md#Access control"),
            ],
        });

        let reviewed = review.read(&[], &answer, Refusals::new(true)).unwrap();

        assert_eq!(reviewed.ledger.len(), 1, "{:?}", reviewed.refused);
        assert_eq!(reviewed.refused.len(), 2, "{:?}", reviewed.refused);
    }
}
