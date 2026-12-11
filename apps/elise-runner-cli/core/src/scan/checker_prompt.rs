use super::skill_text::{between, core_principles, fenced_after, part, read_file, RUNNER_RULES};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

const REPORTING: &str = "VALIDATION-AND-REPORTING.md";
const SKILL: &str = "SKILL.md";
const SCHEMA: &str = "report-schema.json";

pub(super) const CHECK_ANSWER: &str = r#"{"type":"object","properties":{"decision":{"type":"string","enum":["confirmed","needs_validation","rejected"]},"record":{"type":"object"}},"required":["decision","record"]}"#;

pub(super) const FINAL_ANSWER: &str = r#"{"type":"object","properties":{"decision":{"type":"string","enum":["verified","replace"]},"fingerprint":{"type":"string"},"reason":{"type":"string"},"record":{"type":"object"}},"required":["decision"]}"#;

pub(super) struct Skill {
    candidate_prompt: String,
    record_checks: String,
    final_checks: String,
    principles: String,
    schema: String,
    folder: std::path::PathBuf,
}

impl Skill {
    pub(super) fn read(folder: &Path) -> Result<Skill, String> {
        let (reporting, skill, schema) = (read_file(folder, REPORTING)?, read_file(folder, SKILL)?, read_file(folder, SCHEMA)?);
        Ok(Skill {
            candidate_prompt: part(fenced_after(&reporting, "#### Candidate-verifier prompt"), "candidate-verifier prompt")?,
            record_checks: part(
                between(&reporting, "For `confirmed`, require it to check:", "Each verifier returns exactly one JSON object"),
                "final record checks",
            )?,
            final_checks: part(between(&reporting, "### Phase 5:", "### Phase 6:"), "final verification rules")?,
            principles: core_principles(&skill)?,
            schema: part(serde_json::from_str::<Value>(&schema).ok().map(|schema| schema.to_string()).as_deref(), "report schema")?,
            folder: folder.to_path_buf(),
        })
    }

    fn companion_rules(&self, units: &[Value]) -> Vec<String> {
        let mut files: Vec<&str> = units
            .iter()
            .flat_map(|unit| unit["selected_companion_blocks"].as_array().into_iter().flatten())
            .filter_map(|block| block.as_str()?.split('#').next())
            .filter(|file| file.ends_with(".md") && file.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)))
            .collect();
        files.sort_unstable();
        files.dedup();
        files
            .into_iter()
            .filter_map(|file| {
                let text = fs::read_to_string(self.folder.join(file)).ok()?.replace("\r\n", "\n");
                let rules = &text[text.find("\n## Validation rules")?..];
                let end = rules[1..].find("\n## ").map_or(rules.len(), |at| at + 1);
                Some(format!("From {file}:\n{}", rules[..end].trim()))
            })
            .collect()
    }
}

pub(super) struct About<'a> {
    pub(super) skill: &'a Skill,
    pub(super) agent_id: &'a str,
    pub(super) fingerprint: &'a str,
    pub(super) units: &'a [Value],
    pub(super) architecture: &'a str,
    pub(super) prior: &'a [Value],
    pub(super) open: Option<&'a Value>,
    pub(super) scope: &'a [String],
}

impl About<'_> {
    fn opening(&self, task: &str) -> Vec<String> {
        let mut parts = vec![
            format!("You are one checker in a security audit. You did not hunt this candidate.\nTask: {task}"),
            RUNNER_RULES.to_string(),
        ];
        if !self.scope.is_empty() {
            parts.push(format!(
                "This audit covers only these folders: {}. A candidate whose vulnerable code is outside them is rejected.",
                self.scope.join(", ")
            ));
        }
        parts
    }

    fn shared_context(&self, parts: &mut Vec<String>) {
        parts.push(self.skill.principles.clone());
        if !self.architecture.is_empty() {
            parts.push(format!("The architecture notes of this audit:\n{}", self.architecture));
        }
        parts.push(format!("report-schema.json, the shape a record must match:\n{}", self.skill.schema));
    }

    fn own_context(&self, parts: &mut Vec<String>) {
        parts.push(format!("Your agent ID is {}.\nCandidate fingerprint: {}", self.agent_id, self.fingerprint));
        let units: Vec<Value> = self
            .units
            .iter()
            .map(|unit| {
                json!({
                    "coverage_id": unit["coverage_id"], "surface": unit["surface"], "boundary": unit["boundary"],
                    "attack_class": unit["attack_class"], "starting_paths": unit["starting_paths"], "local_checks": unit["local_checks"],
                })
            })
            .collect();
        parts.push(format!("The coverage units this candidate belongs to, with the hunter's checks:\n{}", Value::Array(units)));
        let rules = self.skill.companion_rules(self.units);
        if !rules.is_empty() {
            parts.push(rules.join("\n\n"));
        }
        if let Some(open) = self.open {
            parts.push(format!(
                "An earlier audit of this branch reported this fingerprint and it is still open. Decide from the current source, not from that report:\n{open}"
            ));
        }
        if !self.prior.is_empty() {
            parts.push(format!("Records of earlier scans with the same fingerprint:\n{}", Value::Array(self.prior.to_vec())));
        }
    }

    pub(super) fn check(&self, candidate: &[Value]) -> String {
        let mut parts = self.opening("validate the candidate, then check the record you return");
        parts.push(self.skill.candidate_prompt.clone());
        parts.push(format!("Before you answer, check the record you return as a final verifier would.\n{}", self.skill.record_checks));
        self.shared_context(&mut parts);
        self.own_context(&mut parts);
        if candidate.is_empty() {
            parts.push("The hunter left no record for this fingerprint, only the coverage units above. Establish from the source what was claimed and write the record yourself.".to_string());
        } else {
            parts.push(format!("The candidate:\n{}", Value::Array(candidate.to_vec())));
        }
        parts.push(format!(
            "Answer with {{\"decision\": \"confirmed|needs_validation|rejected\", \"record\": {{...}}}}. The record's verdict is your decision and its fingerprint is {}.",
            self.fingerprint
        ));
        parts.join("\n\n")
    }

    pub(super) fn final_check(&self, record: &Value) -> String {
        let mut parts = self.opening("verify this final record with fresh eyes");
        parts.push(self.skill.final_checks.clone());
        self.shared_context(&mut parts);
        self.own_context(&mut parts);
        parts.push(format!("The record to verify:\n{record}"));
        parts.push(format!(
            "Answer with {{\"decision\": \"verified\", \"fingerprint\": \"{0}\"}}, or with {{\"decision\": \"replace\", \"reason\": \"...\", \"record\": {{...}}}} whose fingerprint is {0}.",
            self.fingerprint
        ));
        parts.join("\n\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_part_of_the_checker_prompt_is_found_in_the_bundled_skill() {
        let skill = Skill::read(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../elise-engine-api/skills/security-audit")).unwrap();

        assert!(skill.candidate_prompt.contains("Try to refute it"));
        assert!(skill.record_checks.contains("For `needs_validation`, require it to check"));
        assert!(skill.final_checks.contains("fresh `research` verifier"));
        assert!(skill.principles.contains("Require a boundary and result"));
        assert!(skill.schema.contains("\"needs_validation\""));
    }

    #[test]
    fn two_checker_prompts_of_one_scan_are_the_same_up_to_the_end_of_the_shared_part() {
        let skill = Skill::read(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../elise-engine-api/skills/security-audit")).unwrap();
        let scope = vec!["src".to_string()];
        let (first, second) = (vec![json!({ "surface": "FIRST-SURFACE" })], vec![json!({ "surface": "SECOND-SURFACE" })]);
        let about = |agent_id, fingerprint, units| About {
            skill: &skill,
            agent_id,
            fingerprint,
            units,
            architecture: "ARCH NOTES",
            prior: &[],
            open: None,
            scope: &scope,
        };
        let shared = |a: &str, b: &str| a.bytes().zip(b.bytes()).take_while(|(x, y)| x == y).count();

        let (a, b) = (about("agent-AAA", "fp-AAA", &first), about("agent-BBB", "fp-BBB", &second));
        let (check_a, check_b) = (a.check(&[json!({ "title": "ONE" })]), b.check(&[json!({ "title": "TWO" })]));
        let (final_a, final_b) = (a.final_check(&json!({ "title": "ONE" })), b.final_check(&json!({ "title": "TWO" })));

        let check_prefix = &check_a[..shared(&check_a, &check_b)];
        for part in [&skill.candidate_prompt, &skill.record_checks, &skill.principles, &skill.schema, "ARCH NOTES"] {
            assert!(check_prefix.contains(part), "missing from the shared start of a check: {part}");
        }
        let final_prefix = &final_a[..shared(&final_a, &final_b)];
        for part in [&skill.final_checks, &skill.principles, &skill.schema, "ARCH NOTES"] {
            assert!(final_prefix.contains(part), "missing from the shared start of a final check: {part}");
        }
    }
}
