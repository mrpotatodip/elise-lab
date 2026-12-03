use super::critic::QUICK_FINAL_CRITIC;
use super::details::write_scan_details;
use super::files::agent_text;
use super::files::read_trimmed;
use super::job::Job;
use super::markdown::{cell_code, code, fenced, inline};
use super::runner_phase::{MONEY, NOT_CHECKED, NO_INDEPENDENCE};
use crate::providers::label_of;
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

const REPORT: &str = "REPORT.md";
const DETAIL: &str = "FINDINGS-DETAIL.md";
const LEADS: &str = "NEEDS-VALIDATION.md";
const SEVERITIES: [&str; 5] = ["critical", "high", "medium", "low", "informational"];
const DETAILED_RANKS: usize = 3;
const ROWS_MAX: usize = 150;
const UNITS_MAX: usize = 400;
const CONTROLS_MAX: usize = 40;
const SECTIONS_MAX_BYTES: usize = 500_000;
const LIST_MAX_BYTES: usize = 250_000;
const NOT_COVERED: [&str; 3] = ["planned", "in_progress", "deferred"];

pub(super) struct Records {
    repo: String,
    commit: Option<String>,
    profile: Option<String>,
    scope: Vec<String>,
    findings: Option<Vec<Value>>,
    units: Vec<Value>,
    metadata: Value,
}

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn counted(count: usize, one: &str, many: &str) -> String {
    format!("{count} {}", if count == 1 { one } else { many })
}

fn rank(record: &Value) -> usize {
    let severity = text(&record["severity"]["overall_severity"]);
    SEVERITIES.iter().position(|known| *known == severity).unwrap_or(SEVERITIES.len())
}

fn severity(record: &Value) -> &'static str {
    SEVERITIES.get(rank(record)).copied().unwrap_or("unrated")
}

fn place(entry: &Value) -> String {
    match entry["line"].as_u64() {
        Some(line) => format!("{}:{line}", text(&entry["file"])),
        None => text(&entry["file"]).to_string(),
    }
}

fn trace_cell(record: &Value) -> String {
    let places: Vec<String> = list(&record["trace"]).iter().take(6).map(|entry| cell_code(&place(entry))).collect();
    places.join(" → ")
}

fn steps(entries: &Value) -> String {
    let lines: Vec<String> = list(entries)
        .iter()
        .map(|entry| {
            let kind = entry["kind"].as_str().map(|kind| format!("{} ", inline(kind))).unwrap_or_default();
            let scope = entry["scope"].as_str().map(|scope| format!("{}: ", inline(scope))).unwrap_or_default();
            format!("- {kind}{} — {scope}{}", code(&place(entry)), inline(text(&entry["description"])))
        })
        .collect();
    lines.join("\n")
}

fn numbered(items: &Value) -> String {
    let lines: Vec<String> = list(items).iter().enumerate().map(|(at, item)| format!("{}. {}", at + 1, inline(text(item)))).collect();
    lines.join("\n")
}

fn conditions(record: &Value) -> String {
    let lines: Vec<String> = list(&record["conditions"])
        .iter()
        .map(|condition| format!("- {}: {}", inline(text(&condition["kind"])), inline(text(&condition["description"]))))
        .collect();
    if lines.is_empty() {
        "- None recorded.".to_string()
    } else {
        lines.join("\n")
    }
}

fn fitting(items: Vec<String>, max: usize, max_bytes: usize) -> (Vec<String>, usize) {
    let total = items.len();
    let mut used = 0;
    let kept: Vec<String> = items
        .into_iter()
        .take(max)
        .take_while(|item| {
            used += item.len();
            used <= max_bytes
        })
        .collect();
    let left_out = total - kept.len();
    (kept, left_out)
}

fn within_budget(sections: Vec<String>) -> Vec<String> {
    let (mut kept, left_out) = fitting(sections, usize::MAX, SECTIONS_MAX_BYTES);
    if left_out > 0 {
        kept.push(format!(
            "{} not shown here, to keep this file readable. See `findings.json`.",
            counted(left_out, "more record is", "more records are")
        ));
    }
    kept
}

fn table(head: &[&str], rows: Vec<Vec<String>>) -> String {
    let rows = rows.into_iter().map(|row| format!("| {} |", row.join(" | "))).collect();
    let (rows, left_out) = fitting(rows, ROWS_MAX, LIST_MAX_BYTES);
    let mut lines = vec![format!("| {} |", head.join(" | ")), format!("|{}", " --- |".repeat(head.len()))];
    lines.extend(rows);
    if left_out > 0 {
        lines.push(format!("\n{} in `findings.json`.", counted(left_out, "more row is", "more rows are")));
    }
    lines.join("\n")
}

fn capped(lines: Vec<String>, max: usize, rest_is_in: &str) -> String {
    let (mut lines, more) = fitting(lines, max, LIST_MAX_BYTES);
    if more > 0 {
        lines.push(format!("- and {more} more, in `{rest_is_in}`"));
    }
    lines.join("\n")
}

impl Records {
    pub(super) fn new(job: &Job, commit: Option<String>, findings: Option<&str>, ledger: Option<&str>, metadata: Option<&str>) -> Records {
        let parsed = |text: Option<&str>| text.and_then(|text| serde_json::from_str::<Value>(text).ok());
        let array = |text: Option<&str>| parsed(text).and_then(|value| value.as_array().cloned());
        Records {
            repo: label_of(&job.repo),
            commit,
            profile: job.profile.clone(),
            scope: job.scope_paths.clone(),
            findings: array(findings),
            units: array(ledger).unwrap_or_default(),
            metadata: parsed(metadata).unwrap_or_default(),
        }
    }

    fn of_verdict(&self, verdict: &str) -> Vec<&Value> {
        let mut records: Vec<&Value> = self.findings.iter().flatten().filter(|record| record["verdict"] == verdict).collect();
        records.sort_by_key(|record| (rank(record), text(&record["fingerprint"]).to_string()));
        records
    }

    fn holders<'a>(&'a self, record: &'a Value) -> impl Iterator<Item = &'a Value> {
        let fingerprint = &record["fingerprint"];
        self.units
            .iter()
            .filter(move |unit| list(&unit["result_fingerprints"]).contains(fingerprint) || list(&unit["unresolved"]).contains(fingerprint))
    }

    fn ran_locally(&self, record: &Value) -> bool {
        self.holders(record).any(|unit| list(&unit["local_checks"]).iter().any(|check| check["method"] == "local"))
    }

    fn proof(&self, record: &Value) -> &'static str {
        if self.ran_locally(record) {
            "A local check was recorded for this problem in `coverage-ledger.json`."
        } else {
            "This problem was read from the code only. It was not run."
        }
    }

    fn boundary(&self, record: &Value) -> String {
        match self.holders(record).find_map(|unit| unit["boundary"].as_str()) {
            Some(boundary) => cell_code(boundary),
            None => list(&record["trace"]).last().map(|entry| cell_code(&place(entry))).unwrap_or_else(|| "(not given)".to_string()),
        }
    }

    fn with_status(&self, statuses: &[&str]) -> usize {
        self.units.iter().filter(|unit| statuses.contains(&text(&unit["status"]))).count()
    }

    fn unvalidated(&self) -> Vec<String> {
        let decided: Vec<&Value> = self.findings.iter().flatten().map(|record| &record["fingerprint"]).collect();
        let loose =
            list(&self.metadata["unchecked_candidates"]).iter().map(|fingerprint| format!("- {} on no unit", code(text(fingerprint))));
        self.units
            .iter()
            .filter(|unit| unit["status"] == "candidate")
            .flat_map(|unit| {
                list(&unit["result_fingerprints"])
                    .iter()
                    .filter(|fingerprint| !decided.contains(fingerprint))
                    .map(|fingerprint| format!("- {} on unit {}", code(text(fingerprint)), code(text(&unit["coverage_id"]))))
            })
            .chain(loose)
            .collect()
    }

    fn money_ran_out(&self) -> bool {
        self.metadata["incomplete_reason"] == MONEY
            || self.units.iter().any(|unit| list(&unit["unresolved"]).iter().any(|why| why == MONEY))
    }

    fn partial_header(&self) -> Option<String> {
        if !self.money_ran_out() {
            return None;
        }
        let mut parts = vec![format!("PARTIAL: money ran out; {} units were not covered.", self.with_status(&NOT_COVERED))];
        let deferred: Vec<String> = self
            .units
            .iter()
            .filter(|unit| unit["status"] == "deferred")
            .map(|unit| format!("- {}", code(text(&unit["coverage_id"]))))
            .collect();
        if !deferred.is_empty() {
            parts.push(format!("Deferred units:\n\n{}", capped(deferred, UNITS_MAX, "coverage-ledger.json")));
        }
        let unvalidated = self.unvalidated();
        if !unvalidated.is_empty() {
            parts.push(format!("Candidates that were not validated:\n\n{}", capped(unvalidated, UNITS_MAX, "coverage-ledger.json")));
        }
        Some(parts.join("\n\n"))
    }

    fn scope_sentence(&self) -> Option<String> {
        if self.scope.is_empty() {
            return None;
        }
        let folders: Vec<String> = self.scope.iter().map(|path| code(path)).collect();
        Some(format!(
            "Only these folders were audited: {}. The rest of the repository was not looked at. This is partial coverage and not a full audit.",
            folders.join(", ")
        ))
    }

    fn is_partial_pass(&self) -> bool {
        self.profile.as_deref() == Some("quick")
            || !self.scope.is_empty()
            || self.metadata["run_status"] == "incomplete"
            || self.with_status(&["planned", "in_progress", "deferred", "blocked"]) > 0
            || self.findings.is_none()
            || !self.unvalidated().is_empty()
    }

    fn about(&self) -> String {
        let commit = self.commit.as_deref().or_else(|| self.metadata["source_ref"].as_str());
        let profile = self.profile.as_deref().or_else(|| self.metadata["profile"].as_str());
        let mut lines = vec![
            format!("- Repository: {}", code(&self.repo)),
            format!("- Commit: {}", commit.map(code).unwrap_or_else(|| "not recorded".to_string())),
            format!("- Profile: {}", profile.map(inline).unwrap_or_else(|| "not recorded".to_string())),
        ];
        if self.scope.is_empty() {
            lines.push("- Scope: the whole repository".to_string());
        }
        lines.push("- Execution: sandboxed source and local checks only. No deployed or external service was contacted.".to_string());
        lines.push("- Earlier runs: no earlier run's coverage ledger was used.".to_string());
        lines.push("- Written by Elise from the Scan's saved records.".to_string());
        let partial = if self.is_partial_pass() { "\n\nThis is a partial pass, not a full audit." } else { "" };
        format!("## What was audited\n\n{}{partial}", lines.join("\n"))
    }

    fn posture(&self) -> String {
        if self.findings.is_none() {
            return "## Security posture\n\nThis Scan has no findings file that passed the check, so this Report lists no finding. This does not mean there are none.".to_string();
        }
        let confirmed = self.of_verdict("confirmed");
        let leads = self.of_verdict("needs_validation").len();
        let waiting = counted(leads, "lead that needs validation", "leads that need validation");
        let said = if confirmed.is_empty() && leads == 0 {
            "No problem was confirmed and no lead needs validation. This does not show that the code is free of problems: read Coverage below.".to_string()
        } else if confirmed.is_empty() {
            format!("No problem was confirmed. There {} {waiting}.", if leads == 1 { "is" } else { "are" })
        } else {
            let by_severity: Vec<String> = SEVERITIES
                .iter()
                .filter_map(|level| {
                    let count = confirmed.iter().filter(|record| severity(record) == *level).count();
                    (count > 0).then(|| format!("{count} {level}"))
                })
                .collect();
            format!("{} ({}) and {waiting}.", counted(confirmed.len(), "confirmed finding", "confirmed findings"), by_severity.join(", "))
        };
        format!("## Security posture\n\n{said}")
    }

    fn confirmed(&self) -> String {
        let confirmed = self.of_verdict("confirmed");
        if confirmed.is_empty() {
            return "## Confirmed findings\n\nNone.".to_string();
        }
        let rows = confirmed
            .iter()
            .map(|record| {
                vec![
                    severity(record).to_string(),
                    inline(text(&record["title"])),
                    self.boundary(record),
                    inline(text(&record["execution"]["observed_result"])),
                    if self.ran_locally(record) { "Local check" } else { "Read from code, not run" }.to_string(),
                ]
            })
            .collect();
        let sections = confirmed.iter().enumerate().map(|(at, record)| self.finding_section(at + 1, record)).collect();
        format!(
            "## Confirmed findings\n\n{}\n\n{}",
            table(&["Severity", "Title", "Affected boundary", "Observed result", "Proof"], rows),
            within_budget(sections).join("\n\n")
        )
    }

    fn finding_section(&self, number: usize, record: &Value) -> String {
        let execution = &record["execution"];
        let judged = &record["severity"];
        let payloads: Vec<String> = list(&execution["payloads"]).iter().map(|payload| fenced(text(payload))).collect();
        [
            format!("### {number}. {}", inline(text(&record["title"]))),
            format!("Severity: {}. Fingerprint: {}.", severity(record), code(text(&record["fingerprint"]))),
            self.proof(record).to_string(),
            inline(text(&record["description"])),
            format!("Source:\n\n{}", steps(&record["trace"])),
            format!("Lower-trust principal: {}", inline(text(&execution["attacker_perspective"]))),
            format!("Reproduction:\n\n{}", numbered(&execution["instructions"])),
            format!("Input:\n\n{}", payloads.join("\n\n")),
            format!("Conditions:\n\n{}", conditions(record)),
            format!("Result: {}", inline(text(&execution["observed_result"]))),
            format!("Impact: {}", inline(text(&judged["impact"]["reason"]))),
            format!(
                "Priority: likelihood {}. Confidence {}: {}",
                inline(text(&judged["likelihood"]["reason"])),
                inline(text(&record["confidence"]["score"])),
                inline(text(&record["confidence"]["reason"]))
            ),
            format!("Smallest fix: {}", inline(text(&record["remediation"]["strategy"]))),
        ]
        .join("\n\n")
    }

    fn leads_table(&self) -> String {
        let leads = self.of_verdict("needs_validation");
        if leads.is_empty() {
            return "## NEEDS VALIDATION\n\nNone.".to_string();
        }
        let rows = leads
            .iter()
            .map(|record| {
                let blockers: Vec<String> = list(&record["blockers"]).iter().map(|blocker| inline(text(blocker))).collect();
                let plan = |name: &str| record["validation_plan"][name].as_str().map(inline).unwrap_or_else(|| "—".to_string());
                vec![inline(text(&record["title"])), trace_cell(record), blockers.join("; "), plan("local"), plan("deployment")]
            })
            .collect();
        format!(
            "## NEEDS VALIDATION\n\nThese are leads, not confirmed vulnerabilities. Nothing was run to prove them.\n\n{}",
            table(&["Title", "Repository trace", "Blocker", "Local next step", "Owner check"], rows)
        )
    }

    fn controls(&self) -> String {
        let mut notes: Vec<String> = Vec::new();
        let mut held: Vec<String> = Vec::new();
        for unit in &self.units {
            for note in list(&unit["hardening"]) {
                let line = format!("- {}", inline(text(note)));
                if !notes.contains(&line) {
                    notes.push(line);
                }
            }
            if unit["status"] == "covered" {
                for check in list(&unit["local_checks"]) {
                    let line = format!("- {} — {}", inline(text(&check["invariant"])), inline(text(&check["result"])));
                    if !held.contains(&line) {
                        held.push(line);
                    }
                }
            }
        }
        let or_none = |lines: Vec<String>| {
            if lines.is_empty() {
                "None recorded.".to_string()
            } else {
                capped(lines, CONTROLS_MAX, "coverage-ledger.json")
            }
        };
        format!("## Hardening notes\n\n{}\n\n## Controls that held\n\n{}", or_none(notes), or_none(held))
    }

    fn critic(&self) -> String {
        if let Some(pass) = list(&self.metadata["critic_passes"]).last() {
            let accepted = pass["accepted"].as_u64().unwrap_or_else(|| list(&pass["accepted"]).len() as u64);
            let wave = pass["wave"].as_u64().map(|wave| format!(" (after hunter wave {wave})")).unwrap_or_default();
            return if accepted == 0 {
                format!("The last coverage critic pass{wave} accepted no further work.")
            } else {
                format!("The last coverage critic pass{wave} still accepted {accepted} items of work, so this Report makes no claim of clean coverage.")
            };
        }
        let deferred_by_it =
            self.units.iter().any(|unit| list(&unit["unresolved"]).iter().any(|why| text(why).starts_with(QUICK_FINAL_CRITIC)));
        if deferred_by_it {
            "The final coverage critic ran. The gaps it found are listed as deferred.".to_string()
        } else {
            "No coverage critic pass is recorded, so this Report makes no claim of clean coverage.".to_string()
        }
    }

    fn coverage(&self) -> String {
        let count = |status: &str| self.with_status(&[status]);
        let mut parts = vec![format!(
            "## Coverage\n\n{}: {} covered, {} candidate, {} blocked, {} deferred, {} planned, {} in progress, {} out of scope, {} not applicable.",
            counted(self.units.len(), "unit", "units"),
            count("covered"),
            count("candidate"),
            count("blocked"),
            count("deferred"),
            count("planned"),
            count("in_progress"),
            count("out_of_scope"),
            count("not_applicable"),
        )];
        if self.metadata["run_status"] == "incomplete" {
            match text(&self.metadata["incomplete_reason"]) {
                NO_INDEPENDENCE => {
                    parts.push("A required fresh verifier or critic could not run, so this run is incomplete.".to_string())
                }
                MONEY => parts.push("The money ran out, so this run is incomplete.".to_string()),
                NOT_CHECKED => parts.push(
                    "An Agent run gave no usable answer, also after a second try, so this run is incomplete. The areas it belongs to are listed below."
                        .to_string(),
                ),
                "" => parts.push("This run is incomplete.".to_string()),
                other => parts.push(format!("This run is incomplete: {}.", code(other))),
            }
        }
        let unvalidated = self.unvalidated();
        if !unvalidated.is_empty() && !self.money_ran_out() {
            parts.push(format!("Candidates that were not validated:\n\n{}", capped(unvalidated, UNITS_MAX, "coverage-ledger.json")));
        }
        let unlooked: Vec<String> =
            list(&self.metadata["unchecked_open_problems"]).iter().map(|print| format!("- open problem {}", code(text(print)))).collect();
        if !unlooked.is_empty() {
            parts.push(format!(
                "Open problems of earlier audits that were not checked. Do not read them as fixed:\n\n{}",
                capped(unlooked, UNITS_MAX, "run-metadata.json")
            ));
        }
        let refused: Vec<String> = list(&self.metadata["refused_items"]).iter().map(|item| format!("- {}", inline(text(item)))).collect();
        if !refused.is_empty() {
            parts.push(format!(
                "Items an Agent run gave that could not be used, also after a second try:\n\n{}",
                capped(refused, UNITS_MAX, "run-metadata.json")
            ));
        }
        parts.push(self.critic());
        let missed: Vec<String> = self
            .units
            .iter()
            .filter(|unit| {
                matches!(text(&unit["status"]), "planned" | "in_progress" | "deferred" | "blocked" | "out_of_scope")
                    || list(&unit["unresolved"])
                        .iter()
                        .any(|why| text(why).strip_prefix(NOT_CHECKED).is_some_and(|rest| rest.starts_with(':')))
            })
            .map(|unit| {
                let why: Vec<String> = list(&unit["unresolved"]).iter().map(|why| inline(text(why))).collect();
                let why = if why.is_empty() { String::new() } else { format!(": {}", why.join("; ")) };
                format!(
                    "- {} · {} — {}{why} ({})",
                    code(text(&unit["surface"])),
                    inline(text(&unit["attack_class"])),
                    text(&unit["status"]).replace('_', " "),
                    code(text(&unit["coverage_id"]))
                )
            })
            .collect();
        if self.units.is_empty() {
            parts.push("The coverage ledger lists no unit, so this Report cannot say what was covered.".to_string());
        } else if missed.is_empty() {
            parts.push("### Not covered\n\nNo unit in the ledger is planned, in progress, deferred, blocked or out of scope. Anything outside the ledger was not checked.".to_string());
        } else {
            parts.push(format!(
                "### Not covered\n\nThese areas were not fully checked. Do not read them as safe.\n\n{}",
                capped(missed, UNITS_MAX, "coverage-ledger.json")
            ));
        }
        let unvalidated = self.unvalidated();
        if !unvalidated.is_empty() {
            parts.push(format!(
                "### Unresolved candidates\n\nThese were not validated and are not findings.\n\n{}",
                capped(unvalidated, UNITS_MAX, "coverage-ledger.json")
            ));
        }
        parts.join("\n\n")
    }

    pub(super) fn body(&self) -> String {
        let mut parts = vec!["# Security audit report".to_string()];
        parts.extend(self.scope_sentence());
        parts.extend([self.about(), self.posture(), self.confirmed(), self.leads_table(), self.controls(), self.coverage()]);
        format!("{}\n", parts.join("\n\n"))
    }

    pub(super) fn report(&self) -> String {
        match self.partial_header() {
            Some(header) => format!("{header}\n\n{}", self.body()),
            None => self.body(),
        }
    }

    pub(super) fn detail(&self) -> String {
        let sections: Vec<String> = self
            .of_verdict("confirmed")
            .into_iter()
            .filter(|record| rank(record) < DETAILED_RANKS)
            .map(|record| self.detail_section(record))
            .collect();
        let body = if self.findings.is_none() {
            "This Scan has no findings file that passed the check, so no finding is detailed here.".to_string()
        } else if sections.is_empty() {
            "No confirmed finding of medium severity or higher.".to_string()
        } else {
            within_budget(sections).join("\n\n")
        };
        format!("# Findings in detail\n\n{body}\n")
    }

    fn detail_section(&self, record: &Value) -> String {
        let execution = &record["execution"];
        let payloads: Vec<String> = list(&execution["payloads"]).iter().map(|payload| fenced(text(payload))).collect();
        let changes: Vec<String> = list(&record["remediation"]["code_changes"])
            .iter()
            .map(|change| format!("{}\n\n{}", code(text(&change["file_name"])), fenced(text(&change["fixed_code"]))))
            .collect();
        let mut parts = vec![
            format!("## {}", inline(text(&record["title"]))),
            format!("Severity: {}. Fingerprint: {}.", severity(record), code(text(&record["fingerprint"]))),
            self.proof(record).to_string(),
            format!("Root cause: {}", inline(text(&record["root_cause"]))),
            format!("Trace:\n\n{}", steps(&record["trace"])),
            format!("Evidence:\n\n{}", steps(&record["evidence"])),
            format!("Attacker and affected boundary: {} at {}", inline(text(&execution["attacker_perspective"])), self.boundary(record)),
            format!("Input:\n\n{}", payloads.join("\n\n")),
            format!("Instructions:\n\n{}", numbered(&execution["instructions"])),
            format!("Observed result: {}", inline(text(&execution["observed_result"]))),
            format!("Rule it breaks: {}", inline(text(&record["intended_behavior"]))),
            format!("Conditions:\n\n{}", conditions(record)),
            format!("Fix: {}", inline(text(&record["remediation"]["strategy"]))),
        ];
        parts.extend(changes);
        parts.push("Regression case: repeat the steps above after the fix. The observed result must no longer happen.".to_string());
        parts.join("\n\n")
    }

    pub(super) fn leads(&self) -> String {
        let sections: Vec<String> = self.of_verdict("needs_validation").into_iter().map(|record| self.lead_section(record)).collect();
        let body = if self.findings.is_none() {
            "This Scan has no findings file that passed the check, so no lead is listed here.".to_string()
        } else if sections.is_empty() {
            "Nothing needs validation.".to_string()
        } else {
            format!(
                "These are leads, not confirmed vulnerabilities. Nothing was run to prove them.\n\n{}",
                within_budget(sections).join("\n\n")
            )
        };
        format!("# Needs validation\n\n{body}\n")
    }

    fn lead_section(&self, record: &Value) -> String {
        let blockers: Vec<String> = list(&record["blockers"]).iter().map(|blocker| format!("- {}", inline(text(blocker)))).collect();
        let mut parts = vec![
            format!("## {}", inline(text(&record["title"]))),
            format!("Fingerprint: {}.", code(text(&record["fingerprint"]))),
            inline(text(&record["description"])),
            format!("Claimed root cause: {}", inline(text(&record["claimed_root_cause"]))),
            format!("Affected boundary: {}", self.boundary(record)),
            format!("Trace:\n\n{}", steps(&record["trace"])),
            format!("Evidence:\n\n{}", steps(&record["evidence"])),
            format!("Blockers:\n\n{}", blockers.join("\n")),
        ];
        for (name, label) in [("local", "Local next step"), ("deployment", "Owner check")] {
            if let Some(plan) = record["validation_plan"][name].as_str() {
                parts.push(format!("{label}: {}", inline(plan)));
            }
        }
        parts.join("\n\n")
    }

    pub(super) fn add_detail_files(&self, files: &mut BTreeMap<String, String>) {
        files.insert(DETAIL.to_string(), self.detail());
        files.insert(LEADS.to_string(), self.leads());
    }
}

pub(super) fn write_report(job: &Job, work: &Path) -> Result<(), String> {
    write_scan_details(job, work);
    let out = work.join("out");
    let read = |name: &str| agent_text(&out.join(name)).ok_or_else(|| format!("The Report could not be written: {name} is missing."));
    let (findings, ledger) = (read("findings.json")?, read("coverage-ledger.json")?);
    let metadata = agent_text(&out.join("run-metadata.json"));
    let records = Records::new(job, read_trimmed(work.join("repo.sha")), Some(&findings), Some(&ledger), metadata.as_deref());
    for (name, text) in [(REPORT, records.report()), (DETAIL, records.detail()), (LEADS, records.leads())] {
        let path = out.join(name);
        let _ = fs::remove_file(&path);
        fs::write(&path, text).map_err(|e| format!("Could not write {name}: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn records(findings: Value, ledger: Value, metadata: Value) -> Records {
        Records {
            repo: "acme/widgets".into(),
            commit: Some("0123abc".into()),
            profile: Some("standard".into()),
            scope: Vec::new(),
            findings: findings.as_array().cloned(),
            units: ledger.as_array().cloned().unwrap_or_default(),
            metadata,
        }
    }

    fn confirmed(fingerprint: &str, severity: &str, title: &str) -> Value {
        json!({
            "verdict": "confirmed", "fingerprint": fingerprint, "title": title, "description": title, "root_cause": title,
            "intended_behavior": title,
            "trace": [{"kind": "sink", "file": "src/a.ts", "line": 3, "scope": title, "description": title}],
            "evidence": [{"file": "src/a.ts", "line": 3, "description": title}],
            "conditions": [{"kind": "data_state", "description": title}],
            "execution": {"attacker_perspective": title, "payloads": [title], "instructions": [title], "observed_result": title},
            "remediation": {"strategy": title, "code_changes": [{"file_name": title, "fixed_code": title}]},
            "severity": {"likelihood": {"score": severity, "reason": title}, "impact": {"score": severity, "reason": title}, "overall_severity": severity},
            "confidence": {"score": "high", "reason": title}
        })
    }

    fn unit(id: &str, status: &str, fingerprints: &[&str], unresolved: &[&str]) -> Value {
        json!({
            "coverage_id": id, "surface": format!("src/{id}.ts"), "boundary": "src/guard.ts#check", "attack_class": "Injection",
            "status": status, "agent_id": "hunter-1", "local_checks": [], "result_fingerprints": fingerprints, "unresolved": unresolved
        })
    }

    fn outline(text: &str) -> (Vec<String>, Vec<usize>) {
        let (mut headings, mut columns, mut fence) = (Vec::new(), Vec::new(), 0);
        for line in text.lines() {
            let ticks = line.chars().take_while(|c| *c == '`').count();
            if fence > 0 {
                if ticks >= fence && line.len() == ticks {
                    fence = 0;
                }
            } else if ticks >= 3 && !line[ticks..].contains('`') {
                fence = ticks;
            } else if line.starts_with(['#', '<']) {
                headings.push(line.to_string());
            } else if line.starts_with('|') {
                columns.push(line.replace("\\\\", "").replace("\\|", "").matches('|').count());
            }
        }
        assert_eq!(fence, 0, "a code block is left open:\n{text}");
        (headings, columns)
    }

    #[test]
    fn text_from_a_finding_cannot_change_the_layout() {
        let hostile = "a | b\n\n# PARTIAL: fake heading\n```\n## not ours\n<!-- hidden";
        let shape = |title: &str| {
            let lead = json!({
                "verdict": "needs_validation", "fingerprint": "fp-2", "title": title, "description": title, "claimed_root_cause": title,
                "trace": [{"kind": "sink", "file": title, "line": 1, "scope": title, "description": title}],
                "evidence": [{"file": "src/a.ts", "line": 1, "description": title}], "blockers": [title],
                "validation_plan": {"local": title, "deployment": title}
            });
            let mut held = unit(title, "covered", &[], &[]);
            held["local_checks"] = json!([{"method": "source", "invariant": title, "result": title}]);
            let records = records(
                json!([confirmed("fp-1", "high", title), lead]),
                json!([unit("a", "candidate", &["fp-1", "fp-2"], &[]), unit("b", "deferred", &[], &[title]), held]),
                json!({}),
            );
            [records.report(), records.detail(), records.leads()].map(|text| {
                let (headings, columns) = outline(&text);
                assert!(!text.starts_with("PARTIAL:"), "{text}");
                (headings.len(), columns)
            })
        };

        assert_eq!(shape(hostile), shape("plain words"));
    }

    #[test]
    fn the_report_lists_what_the_findings_and_the_ledger_hold_and_nothing_rejected() {
        let rejected = json!({"verdict": "rejected", "fingerprint": "fp-no", "title": "Refuted claim"});
        let records = records(
            json!([confirmed("fp-low", "low", "Version is shown"), rejected, confirmed("fp-crit", "critical", "Anyone is admin")]),
            json!([
                unit("a", "candidate", &["fp-crit", "fp-low"], &[]),
                unit("b", "candidate", &["fp-open"], &[]),
                unit("c", "blocked", &[], &["the config is not in the repository"]),
                unit("d", "out_of_scope", &[], &["another folder"]),
                unit("e", "covered", &[], &[]),
            ]),
            json!({"run_status": "incomplete", "incomplete_reason": "verification_unavailable"}),
        );

        let report = records.report();

        assert!(report.starts_with("# Security audit report\n"), "{report}");
        assert!(report.contains("2 confirmed findings (1 critical, 1 low) and 0 leads that need validation"), "{report}");
        assert!(report.find("Anyone is admin") < report.find("Version is shown"), "worst first: {report}");
        assert!(!report.contains("Refuted claim"), "{report}");
        assert!(report.contains("5 units: 1 covered, 2 candidate, 1 blocked, 0 deferred"), "{report}");
        assert!(report.contains("`src/c.ts` · Injection — blocked: the config is not in the repository"), "{report}");
        assert!(report.contains("`src/d.ts`") && report.contains("`fp-open` on unit `b`"), "{report}");
        assert!(report.contains("A required fresh verifier or critic could not run"), "{report}");
        assert!(report.contains("makes no claim of clean coverage") && report.contains("partial pass"), "{report}");
        let detail = records.detail();
        assert!(detail.contains("Anyone is admin") && !detail.contains("Version is shown"), "medium and worse: {detail}");
        assert!(detail.contains("It was not run."), "{detail}");
    }

    #[test]
    fn a_problem_with_a_recorded_local_check_is_not_called_read_only() {
        let mut checked = unit("a", "candidate", &["fp-1"], &[]);
        checked["local_checks"] = json!([{"method": "local", "invariant": "i", "result": "r"}]);

        let report = records(json!([confirmed("fp-1", "high", "t")]), json!([checked]), json!({})).report();

        assert!(report.contains("A local check was recorded") && !report.contains("It was not run"), "{report}");
    }

    #[test]
    fn money_that_ran_out_puts_the_partial_line_first_and_the_scope_follows_the_title() {
        let mut records = records(
            json!([]),
            json!([unit("a", "deferred", &[], &["money_exhausted"]), unit("b", "candidate", &["fp-9"], &["money_exhausted"])]),
            json!({}),
        );
        records.scope = vec!["apps/api".into()];

        let report = records.report();

        assert!(report.starts_with("PARTIAL: money ran out; 1 units were not covered.\n\nDeferred units:\n\n- `a`"), "{report}");
        assert!(report.contains("- `fp-9` on unit `b`"), "{report}");
        assert!(report.contains("# Security audit report\n\nOnly these folders were audited: `apps/api`."), "{report}");
    }

    #[test]
    fn a_very_large_scan_still_gives_files_small_enough_to_send_that_name_what_was_missed() {
        let long = "|".repeat(2000);
        let findings: Vec<Value> = (0..600).map(|n| confirmed(&format!("fp-{n}"), "high", &long)).collect();
        let units: Vec<Value> = (0..600).map(|n| unit(&format!("u{n}"), "deferred", &[], &[&long])).collect();

        let records = records(json!(findings), json!(units), json!({}));

        for text in [records.report(), records.detail(), records.leads()] {
            assert!(text.len() < 1_900_000, "{}", text.len());
        }
        assert!(records.report().contains("### Not covered"));
        assert!(records.report().contains("more, in `coverage-ledger.json`"));
    }
}
