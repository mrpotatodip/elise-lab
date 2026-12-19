pub use crate::marks::Share;
use crate::marks::{mark_line, meets, most_common, share};
use serde::Deserialize;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

const SAME_STATUS_MARK: usize = 95;
const SHARED_MARK: usize = 80;
const KNOWN_MARK: usize = 90;
const BLOCKERS: [&str; 3] = ["server_code_absent", "db_procedure_absent", "deployment_config"];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Problems {
    problems: Vec<Problem>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Problem {
    id: String,
    #[serde(default)]
    known: bool,
    findings: Vec<String>,
}

#[derive(Deserialize)]
struct SavedScan {
    scan: Details,
    cost: Option<Cost>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Details {
    status: String,
    commit: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    created_at: Option<String>,
    finished_at: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Cost {
    cost_usd: Option<f64>,
}

#[derive(Deserialize)]
struct Record {
    fingerprint: String,
    verdict: String,
    title: Option<String>,
    blocker: Option<Value>,
    #[serde(default)]
    blockers: Vec<Value>,
}

impl Record {
    fn is_finding(&self) -> bool {
        matches!(self.verdict.as_str(), "confirmed" | "needs_validation")
    }

    fn lacks_a_blocker(&self) -> bool {
        let allowed = |value: &Value| value.as_str().is_some_and(|text| BLOCKERS.contains(&text));
        self.verdict == "needs_validation" && !self.blocker.iter().chain(&self.blockers).any(allowed)
    }
}

struct Scan {
    name: String,
    details: Details,
    cost_usd: Option<f64>,
    skill_version: Option<String>,
    records: Vec<Record>,
}

impl Scan {
    fn failed(&self) -> bool {
        self.details.status != "succeeded"
    }

    fn findings(&self) -> impl Iterator<Item = &Record> {
        self.records.iter().filter(|record| record.is_finding() && !self.failed())
    }

    fn seconds(&self) -> Option<u64> {
        let started = epoch_seconds(self.details.created_at.as_deref()?)?;
        let finished = epoch_seconds(self.details.finished_at.as_deref()?)?;
        u64::try_from(finished - started).ok()
    }
}

fn epoch_seconds(time: &str) -> Option<i64> {
    let part = |from: usize, to: usize| time.get(from..to)?.parse::<i64>().ok();
    let (year, month, day) = (part(0, 4)?, part(5, 7)?, part(8, 10)?);
    let year = if month <= 2 { year - 1 } else { year };
    let of_era = year.rem_euclid(400);
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let days = year.div_euclid(400) * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year;
    Some(days * 86_400 + part(11, 13)? * 3_600 + part(14, 16)? * 60 + part(17, 19)?)
}

fn read(path: &Path) -> Result<String, String> {
    fs::read_to_string(path).map_err(|e| format!("Could not read {}: {e}", path.display()))
}

fn parse<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    serde_json::from_str(&read(path)?).map_err(|e| format!("{} is not what was expected: {e}", path.display()))
}

fn load(dir: &Path) -> Result<Scan, String> {
    let name = dir.file_name().ok_or_else(|| format!("{} is not a Scan's folder", dir.display()))?;
    let saved: SavedScan = parse(&dir.join("scan.json"))?;
    let records = match saved.scan.status.as_str() {
        "succeeded" => parse(&dir.join("findings.json"))?,
        _ => Vec::new(),
    };
    Ok(Scan {
        name: name.to_string_lossy().into_owned(),
        cost_usd: saved.cost.and_then(|cost| cost.cost_usd),
        details: saved.scan,
        skill_version: fs::read_to_string(dir.join("skill-version")).ok().map(|text| text.trim().to_string()),
        records,
    })
}

#[derive(Debug)]
pub struct ScanRow {
    pub name: String,
    pub failed: bool,
    pub findings: usize,
    pub known_found: usize,
    pub cost_usd: Option<f64>,
    pub seconds: Option<u64>,
}

#[derive(Debug)]
pub struct Comparison {
    pub scans: Vec<ScanRow>,
    pub same_status: Option<Share>,
    pub shared: Option<Share>,
    pub known_found: Option<Share>,
    pub duplicates: usize,
    pub unblocked: usize,
    pub warnings: Vec<String>,
    pub unlisted: Vec<String>,
}

impl Comparison {
    pub fn report(&self) -> String {
        let mut lines = vec!["Findings are matched by hand, from the problems file: they have no identity of their own yet.".to_string()];
        lines.extend(self.warnings.iter().map(|warning| format!("WARNING: {warning}")));
        lines.push(String::new());
        for scan in &self.scans {
            let cost = scan.cost_usd.map_or("cost unknown".to_string(), |usd| format!("${usd:.2}"));
            let time = scan.seconds.map_or("time unknown".to_string(), |s| format!("{}m {:02}s", s / 60, s % 60));
            let found = if scan.failed { "FAILED".to_string() } else { format!("{} findings, {} known", scan.findings, scan.known_found) };
            lines.push(format!("{}: {found}, {cost}, {time}", scan.name));
        }
        let total: f64 = self.scans.iter().filter_map(|scan| scan.cost_usd).sum();
        lines.push(format!("Total cost: ${total:.2}"));
        lines.push(String::new());
        let none = |name: &str, count: usize| format!("{}  {name}: {count}, mark 0", if count == 0 { "PASS" } else { "FAIL" });
        lines.push(mark_line("Same candidate, same status", self.same_status, SAME_STATUS_MARK));
        lines.push(mark_line("Findings shared by all Scans", self.shared, SHARED_MARK));
        lines.push(mark_line("Known problems found", self.known_found, KNOWN_MARK));
        lines.push(none("Duplicate Findings", self.duplicates));
        lines.push(none("needs_validation without an allowed blocker", self.unblocked));
        let failed: Vec<&str> = self.scans.iter().filter(|scan| scan.failed).map(|scan| scan.name.as_str()).collect();
        if !failed.is_empty() {
            lines.push(format!("FAIL  Scans that failed: {}", failed.join(", ")));
        }
        if !self.unlisted.is_empty() {
            lines.push(String::new());
            lines.push("In no problem of the problems file, so each counts as its own:".to_string());
            lines.extend(self.unlisted.iter().map(|finding| format!("  {finding}")));
        }
        lines.push(String::new());
        lines.push(format!("Result: {}", self.result()));
        lines.join("\n")
    }

    fn result(&self) -> &'static str {
        let shares = [(self.same_status, SAME_STATUS_MARK), (self.shared, SHARED_MARK), (self.known_found, KNOWN_MARK)];
        let missed = shares.iter().any(|(share, mark)| share.is_some_and(|share| !meets(share, *mark)));
        if missed || self.duplicates > 0 || self.unblocked > 0 || self.scans.iter().any(|scan| scan.failed) {
            "FAIL"
        } else if shares.iter().any(|(share, _)| share.is_none()) {
            "INCOMPLETE"
        } else {
            "PASS"
        }
    }
}

fn warnings(scans: &[Scan]) -> Vec<String> {
    let mut warnings = Vec::new();
    let mut differ = |what: &str, value: &dyn Fn(&Scan) -> Option<String>| {
        let values: Vec<(&str, String)> =
            scans.iter().map(|scan| (scan.name.as_str(), value(scan).unwrap_or_else(|| "not recorded".to_string()))).collect();
        let distinct: BTreeSet<&str> = values.iter().map(|(_, value)| value.as_str()).collect();
        let listed: Vec<String> = values.iter().map(|(name, value)| format!("{name}={value}")).collect();
        if distinct.len() > 1 {
            warnings.push(format!("The Scans differ in {what}: {}", listed.join(", ")));
        } else if distinct.contains("not recorded") {
            warnings.push(format!("No Scan recorded its {what}, so it could not be compared."));
        }
    };
    differ("commit", &|scan| scan.details.commit.clone());
    differ("model", &|scan| scan.details.model.clone());
    differ("effort", &|scan| scan.details.effort.clone());
    differ("Skill version", &|scan| scan.skill_version.clone());
    if scans.len() != 3 {
        warnings.push(format!("The pass marks are set for three Scans, and this compares {}.", scans.len()));
    }
    warnings
}

fn listed(scans: &[Scan], problems: &[Problem]) -> Result<BTreeMap<String, usize>, String> {
    let mut listed = BTreeMap::new();
    for (at, problem) in problems.iter().enumerate() {
        for finding in &problem.findings {
            let names_one = finding.split_once(':').is_some_and(|(name, fingerprint)| {
                scans
                    .iter()
                    .any(|scan| scan.name == name && (scan.failed() || scan.records.iter().any(|record| record.fingerprint == fingerprint)))
            });
            if !names_one {
                return Err(format!("Problem {} names {finding}, which is no Finding of these Scans.", problem.id));
            }
            if listed.insert(finding.clone(), at).is_some() {
                return Err(format!("{finding} is listed twice in the problems file."));
            }
        }
    }
    Ok(listed)
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Key {
    Listed(usize),
    Own(String),
}

fn judged<'a>(scans: &'a [Scan], listed: &BTreeMap<String, usize>) -> BTreeMap<usize, BTreeMap<usize, Vec<&'a Record>>> {
    let mut judged: BTreeMap<usize, BTreeMap<usize, Vec<&Record>>> = BTreeMap::new();
    for (at, scan) in scans.iter().enumerate().filter(|(_, scan)| !scan.failed()) {
        for record in &scan.records {
            if let Some(problem) = listed.get(&format!("{}:{}", scan.name, record.fingerprint)) {
                judged.entry(*problem).or_default().entry(at).or_default().push(record);
            }
        }
    }
    judged
}

pub fn compare(dirs: &[PathBuf], problems_file: &Path) -> Result<Comparison, String> {
    let scans: Vec<Scan> = dirs.iter().map(|dir| load(dir)).collect::<Result<_, _>>()?;
    let names: BTreeSet<&str> = scans.iter().map(|scan| scan.name.as_str()).collect();
    if names.len() != scans.len() {
        return Err("Two Scan folders have the same name. Give each its own.".to_string());
    }
    let problems = parse::<Problems>(problems_file)?.problems;
    let listed = listed(&scans, &problems)?;

    let mut found: BTreeMap<Key, BTreeMap<usize, Vec<&Record>>> = BTreeMap::new();
    let mut unlisted = Vec::new();
    for (at, scan) in scans.iter().enumerate() {
        for record in scan.findings() {
            let reference = format!("{}:{}", scan.name, record.fingerprint);
            let key = match listed.get(&reference) {
                Some(problem) => Key::Listed(*problem),
                None => {
                    let line = format!("{reference} ({})", record.title.as_deref().unwrap_or("no title"));
                    if !unlisted.contains(&line) {
                        unlisted.push(line);
                    }
                    Key::Own(reference)
                }
            };
            found.entry(key).or_default().entry(at).or_default().push(record);
        }
    }

    let known: Vec<usize> = (0..problems.len()).filter(|at| problems[*at].known).collect();
    let rows: Vec<ScanRow> = scans
        .iter()
        .enumerate()
        .map(|(at, scan)| ScanRow {
            name: scan.name.clone(),
            failed: scan.failed(),
            findings: scan.findings().count(),
            known_found: known.iter().filter(|problem| found.get(&Key::Listed(**problem)).is_some_and(|by| by.contains_key(&at))).count(),
            cost_usd: scan.cost_usd,
            seconds: scan.seconds(),
        })
        .collect();

    let (mut same, mut repeated) = (0, 0);
    for by_scan in judged(&scans, &listed).values().filter(|by_scan| by_scan.len() > 1) {
        let statuses = by_scan.values().map(|records| {
            let has = |verdict: &str| records.iter().any(|record| record.verdict == verdict);
            ["confirmed", "needs_validation"].into_iter().find(|verdict| has(verdict)).unwrap_or("rejected")
        });
        same += most_common(statuses).map_or(0, |(_, count)| count);
        repeated += by_scan.len();
    }

    Ok(Comparison {
        same_status: share(same, repeated),
        shared: share(found.values().filter(|by_scan| by_scan.len() == scans.len()).count(), found.len()),
        known_found: share(rows.iter().map(|row| row.known_found).sum(), known.len() * scans.len()),
        duplicates: found.values().flat_map(|by_scan| by_scan.values()).map(|records| records.len() - 1).sum(),
        unblocked: scans.iter().flat_map(Scan::findings).filter(|record| record.lacks_a_blocker()).count(),
        warnings: warnings(&scans),
        unlisted,
        scans: rows,
    })
}
