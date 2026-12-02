use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

const UNIT_FIELDS: [&str; 21] = [
    "hardening",
    "coverage_id",
    "canonical_refs",
    "surface",
    "boundary",
    "subsystem",
    "attack_class",
    "lifecycle",
    "starting_paths",
    "ordinary_attack_class_block",
    "selected_companion_blocks",
    "excluded_blocks",
    "prior_status",
    "attempts",
    "wave",
    "status",
    "agent_id",
    "reviewed_paths",
    "local_checks",
    "result_fingerprints",
    "unresolved",
];
const STATE_FIELDS: [&str; 6] = ["status", "agent_id", "reviewed_paths", "local_checks", "result_fingerprints", "unresolved"];
const REQUIRED_FIELDS: [&str; 19] = [
    "coverage_id",
    "canonical_refs",
    "surface",
    "boundary",
    "subsystem",
    "attack_class",
    "starting_paths",
    "ordinary_attack_class_block",
    "selected_companion_blocks",
    "excluded_blocks",
    "prior_status",
    "attempts",
    "wave",
    "status",
    "agent_id",
    "reviewed_paths",
    "local_checks",
    "result_fingerprints",
    "unresolved",
];
const RESERVED_IDS: [&str; 5] = ["con", "prn", "aux", "nul", "clock$"];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Method {
    Source,
    Local,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Check {
    pub agent_id: String,
    pub reviewed_paths: Vec<String>,
    pub invariant: String,
    pub method: Method,
    pub result: String,
    pub artifact: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Evidence {
    pub checks: Vec<Check>,
}

impl Evidence {
    pub fn reviewed_paths(&self) -> Vec<String> {
        let mut paths: Vec<String> = Vec::new();
        for path in self.checks.iter().flat_map(|check| &check.reviewed_paths) {
            if !paths.contains(path) {
                paths.push(path.clone());
            }
        }
        paths
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum State {
    Planned,
    NotApplicable { unresolved: Vec<String> },
    OutOfScope { unresolved: Vec<String> },
    Deferred { unresolved: Vec<String> },
    InProgress { owner: String },
    Blocked { owner: String, evidence: Evidence, unresolved: Vec<String> },
    Covered { owner: String, evidence: Evidence },
    Candidate { owner: String, evidence: Evidence, fingerprints: Vec<String>, unresolved: Vec<String> },
}

#[derive(Debug, Clone, PartialEq)]
pub struct Unit {
    pub coverage_id: String,
    head: Map<String, Value>,
    pub state: State,
    pub cleared_fingerprints: bool,
}

fn safe_agent_id(id: &str) -> bool {
    let mut chars = id.chars();
    let first = chars.next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit());
    let rest = chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-');
    let reserved = RESERVED_IDS.contains(&id)
        || ((id.starts_with("com") || id.starts_with("lpt"))
            && id.len() == 4
            && id.as_bytes()[3].is_ascii_digit()
            && id.as_bytes()[3] != b'0');
    first && rest && id.len() <= 64 && !reserved
}

fn safe_path(path: &str) -> bool {
    !path.is_empty()
        && !path.starts_with('/')
        && !path.contains('\\')
        && !path.split('/').any(|part| part.is_empty() || part == "." || part == "..")
}

fn text(value: &str) -> bool {
    !value.trim().is_empty()
}

impl Check {
    pub fn check(&self) -> Result<(), String> {
        if !safe_agent_id(&self.agent_id) {
            return Err("agent_id is not a canonical lowercase agent ID".into());
        }
        if self.reviewed_paths.is_empty() || !self.reviewed_paths.iter().all(|path| safe_path(path)) {
            return Err("reviewed_paths must be a nonempty list of repository-relative paths".into());
        }
        if !text(&self.invariant) || !text(&self.result) {
            return Err("invariant and result must be text".into());
        }
        match (&self.method, &self.artifact) {
            (Method::Source, None) => Ok(()),
            (Method::Source, Some(_)) => Err("a source check must have artifact null".into()),
            (Method::Local, Some(artifact))
                if safe_path(artifact)
                    && artifact.len() > format!("agents/{}/artifacts/", self.agent_id).len()
                    && artifact.starts_with(&format!("agents/{}/artifacts/", self.agent_id)) =>
            {
                Ok(())
            }
            (Method::Local, _) => Err("a local check needs an artifact under agents/<its agent_id>/artifacts/".into()),
        }
    }
}

fn checks_of(value: &Value) -> Result<Vec<Check>, String> {
    let list = value.as_array().ok_or("local_checks must be a list")?;
    let mut checks = Vec::new();
    for (index, item) in list.iter().enumerate() {
        if !item.is_object() {
            return Err(format!("local_checks[{index}] is text or another non-object value, not an object with agent_id, reviewed_paths, invariant, method, result and artifact"));
        }
        let check: Check = serde_json::from_value(item.clone()).map_err(|why| format!("local_checks[{index}]: {why}"))?;
        check.check().map_err(|why| format!("local_checks[{index}]: {why}"))?;
        checks.push(check);
    }
    Ok(checks)
}

fn strings(map: &Map<String, Value>, field: &str) -> Result<Vec<String>, String> {
    serde_json::from_value(map.get(field).cloned().unwrap_or(Value::Null)).map_err(|_| format!("{field} must be a list of text"))
}

pub fn check_update(update: &Value) -> Result<String, (Option<String>, String)> {
    let Some(map) = update.as_object() else {
        return Err((None, "an update must be an object".into()));
    };
    let id = map.get("coverage_id").and_then(Value::as_str).map(str::to_string);
    let named = id.clone();
    let refuse = |why: String| Err((named.clone(), why));
    let Some(id) = id else {
        return refuse("coverage_id is missing".into());
    };
    if let Some(field) = map.keys().find(|key| !UNIT_FIELDS.contains(&key.as_str())) {
        return refuse(format!("unknown field {field}"));
    }
    if let Some(checks) = map.get("local_checks") {
        if let Err(why) = checks_of(checks) {
            return refuse(why);
        }
    }
    for field in ["reviewed_paths", "result_fingerprints", "unresolved"] {
        if map.contains_key(field) {
            if let Err(why) = strings(map, field) {
                return refuse(why);
            }
        }
    }
    Ok(id)
}

pub type Refusal = (Option<String>, String);

pub fn split_updates(text: &str) -> Option<(Vec<Value>, Vec<Refusal>)> {
    let parsed: Value = serde_json::from_str(text).ok()?;
    let list = match parsed {
        Value::Array(list) => list,
        Value::Object(map) => match map.get("units") {
            Some(Value::Array(list)) => list.clone(),
            _ => return None,
        },
        _ => return None,
    };
    let mut good = Vec::new();
    let mut refused = Vec::new();
    for update in list {
        match check_update(&update) {
            Ok(_) => good.push(update),
            Err(why) => refused.push(why),
        }
    }
    Some((good, refused))
}

impl Unit {
    pub fn from_value(value: &Value) -> Result<Unit, String> {
        let map = value.as_object().ok_or("a unit must be an object")?;
        let id = map.get("coverage_id").and_then(Value::as_str).ok_or("a unit has no coverage_id")?.to_string();
        let fail = |why: String| format!("unit {id}: {why}");
        if let Some(field) = map.keys().find(|key| !UNIT_FIELDS.contains(&key.as_str())) {
            return Err(fail(format!("unknown field {field}")));
        }
        if let Some(field) = REQUIRED_FIELDS.iter().find(|field| !map.contains_key(**field)) {
            return Err(fail(format!("missing field {field}")));
        }
        let status = map["status"].as_str().ok_or_else(|| fail("status must be text".into()))?;
        let owner = match &map["agent_id"] {
            Value::Null => None,
            Value::String(owner) if safe_agent_id(owner) => Some(owner.clone()),
            _ => return Err(fail("agent_id must be null or a canonical lowercase agent ID".into())),
        };
        let checks = checks_of(&map["local_checks"]).map_err(fail)?;
        let reviewed = strings(map, "reviewed_paths").map_err(fail)?;
        let fingerprints = strings(map, "result_fingerprints").map_err(fail)?;
        let unresolved = strings(map, "unresolved").map_err(fail)?;
        let evidence = Evidence { checks };
        let has_evidence = !evidence.checks.is_empty();
        if !has_evidence && !reviewed.is_empty() {
            return Err(fail("reviewed_paths is not empty but local_checks is".into()));
        }
        let need_owner = |owner: Option<String>| owner.ok_or_else(|| fail(format!("a {status} unit needs an owner")));
        let need_evidence = |has: bool| if has { Ok(()) } else { Err(fail(format!("a {status} unit needs checks"))) };
        let none_yet = |has: bool, owner: &Option<String>| {
            if has || owner.is_some() {
                Err(fail(format!("a {status} unit has no owner and no checks")))
            } else {
                Ok(())
            }
        };
        let mut cleared = false;
        if status != "candidate" && status != "covered" && !fingerprints.is_empty() {
            return Err(fail(format!("a {status} unit has no fingerprints")));
        }
        let state = match status {
            "planned" => {
                none_yet(has_evidence, &owner)?;
                if !unresolved.is_empty() {
                    return Err(fail("a planned unit has nothing unresolved".into()));
                }
                State::Planned
            }
            "not_applicable" | "out_of_scope" | "deferred" => {
                none_yet(has_evidence, &owner)?;
                if unresolved.is_empty() {
                    return Err(fail(format!("a {status} unit needs a reason in unresolved")));
                }
                match status {
                    "not_applicable" => State::NotApplicable { unresolved },
                    "out_of_scope" => State::OutOfScope { unresolved },
                    _ => State::Deferred { unresolved },
                }
            }
            "in_progress" => {
                if has_evidence || !unresolved.is_empty() {
                    return Err(fail("an in_progress unit has no checks and nothing unresolved".into()));
                }
                State::InProgress { owner: need_owner(owner)? }
            }
            "blocked" => {
                need_evidence(has_evidence)?;
                if unresolved.is_empty() {
                    return Err(fail("a blocked unit needs its blocker in unresolved".into()));
                }
                State::Blocked { owner: need_owner(owner)?, evidence, unresolved }
            }
            "covered" => {
                need_evidence(has_evidence)?;
                if !unresolved.is_empty() {
                    return Err(fail("a covered unit has nothing unresolved".into()));
                }
                cleared = !fingerprints.is_empty();
                State::Covered { owner: need_owner(owner)?, evidence }
            }
            "candidate" => {
                need_evidence(has_evidence)?;
                if fingerprints.is_empty() {
                    return Err(fail("a candidate unit needs at least one fingerprint".into()));
                }
                let owner = need_owner(owner)?;
                if evidence.checks.iter().all(|check| check.agent_id == owner) {
                    return Err(fail("a candidate unit needs a check by an agent other than its owner".into()));
                }
                State::Candidate { owner, evidence, fingerprints, unresolved }
            }
            other => return Err(fail(format!("unknown status {other}"))),
        };
        let head =
            map.iter().filter(|(key, _)| !STATE_FIELDS.contains(&key.as_str())).map(|(key, value)| (key.clone(), value.clone())).collect();
        Ok(Unit { coverage_id: id, head, state, cleared_fingerprints: cleared })
    }

    pub fn to_value(&self) -> Value {
        let mut map = self.head.clone();
        let (status, owner, evidence, fingerprints, unresolved): (&str, Option<&String>, Option<&Evidence>, &[String], &[String]) =
            match &self.state {
                State::Planned => ("planned", None, None, &[], &[]),
                State::NotApplicable { unresolved } => ("not_applicable", None, None, &[], unresolved),
                State::OutOfScope { unresolved } => ("out_of_scope", None, None, &[], unresolved),
                State::Deferred { unresolved } => ("deferred", None, None, &[], unresolved),
                State::InProgress { owner } => ("in_progress", Some(owner), None, &[], &[]),
                State::Blocked { owner, evidence, unresolved } => ("blocked", Some(owner), Some(evidence), &[], unresolved),
                State::Covered { owner, evidence } => ("covered", Some(owner), Some(evidence), &[], &[]),
                State::Candidate { owner, evidence, fingerprints, unresolved } => {
                    ("candidate", Some(owner), Some(evidence), fingerprints, unresolved)
                }
            };
        map.insert("status".into(), json!(status));
        map.insert("agent_id".into(), json!(owner));
        map.insert("reviewed_paths".into(), json!(evidence.map(Evidence::reviewed_paths).unwrap_or_default()));
        map.insert("local_checks".into(), json!(evidence.map(|evidence| evidence.checks.clone()).unwrap_or_default()));
        map.insert("result_fingerprints".into(), json!(fingerprints));
        map.insert("unresolved".into(), json!(unresolved));
        Value::Object(map)
    }
}

pub fn read_ledger(text: &str) -> Result<Vec<Unit>, String> {
    let list: Vec<Value> = serde_json::from_str(text).map_err(|_| "the ledger must be a list of units".to_string())?;
    list.iter().map(Unit::from_value).collect()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CheckUpdate {
    #[allow(dead_code)]
    coverage_id: String,
    status: Option<String>,
    agent_id: Option<Value>,
    wave: Option<Value>,
    #[allow(dead_code)]
    reviewed_paths: Option<Vec<String>>,
    local_checks: Option<Vec<Check>>,
    result_fingerprints: Option<Vec<String>>,
    unresolved: Option<Vec<String>>,
}

pub struct CheckUpdates {
    pub applied: usize,
    pub left: Vec<Value>,
    pub refused: Vec<Refusal>,
}

pub fn apply_check_updates(ledger: &mut [Value], updates: Vec<Value>) -> CheckUpdates {
    let mut done = CheckUpdates { applied: 0, left: Vec::new(), refused: Vec::new() };
    for update in updates {
        let id = update.get("coverage_id").and_then(Value::as_str).map(str::to_string);
        let at = id.as_ref().and_then(|id| ledger.iter().position(|unit| unit["coverage_id"].as_str() == Some(id.as_str())));
        let Some(at) = at else {
            done.left.push(update);
            continue;
        };
        match apply_one(&mut ledger[at], update) {
            Ok(()) => done.applied += 1,
            Err(why) => done.refused.push((id, why)),
        }
    }
    done
}

fn apply_one(unit: &mut Value, update: Value) -> Result<(), String> {
    let update: CheckUpdate = serde_json::from_value(update).map_err(|why| why.to_string())?;
    if update.agent_id.as_ref().is_some_and(|owner| *owner != unit["agent_id"]) {
        return Err("a check update cannot change agent_id: the owner stays".into());
    }
    if update.wave.as_ref().is_some_and(|wave| *wave != unit["wave"]) {
        return Err("a check update cannot change wave".into());
    }
    if let Some(status) = update.status {
        unit["status"] = json!(status);
    }
    if let Some(fingerprints) = update.result_fingerprints {
        unit["result_fingerprints"] = json!(fingerprints);
    }
    if let Some(unresolved) = update.unresolved {
        unit["unresolved"] = json!(unresolved);
    }
    if let Some(added) = update.local_checks {
        let mut checks = unit["local_checks"].as_array().cloned().unwrap_or_default();
        for check in added {
            let check = json!(check);
            if !checks.contains(&check) {
                checks.push(check);
            }
        }
        let mut paths: Vec<Value> = Vec::new();
        for path in checks.iter().flat_map(|check| check["reviewed_paths"].as_array().into_iter().flatten()) {
            if !paths.contains(path) {
                paths.push(path.clone());
            }
        }
        unit["local_checks"] = json!(checks);
        unit["reviewed_paths"] = json!(paths);
    }
    Ok(())
}

pub fn example_update() -> String {
    let check = Check {
        agent_id: "hunter-1".into(),
        reviewed_paths: vec!["src/upload.ts".into()],
        invariant: "only images are stored".into(),
        method: Method::Source,
        result: "the type is checked before the write".into(),
        artifact: None,
    };
    let update = json!([{
        "coverage_id": "<the coverage_id of the unit, copied from coverage-ledger.json>",
        "status": "covered",
        "agent_id": "hunter-1",
        "wave": 1,
        "reviewed_paths": ["src/upload.ts"],
        "local_checks": [check],
        "result_fingerprints": [],
        "unresolved": []
    }]);
    update.to_string()
}

pub fn update_shape_note() -> String {
    format!(" A unit in ledger-updates.json looks like this: {}. Every entry of local_checks is an object like the one shown, never a sentence. A verifier adds its own check and never writes agent_id or wave: the owner stays the hunter. A covered unit has an empty result_fingerprints; a candidate unit lists at least one.", example_update())
}

pub fn verify_note(ids: &[String]) -> String {
    format!("This is a second run of the check, for these units only: {}. Each is a candidate with no check by an agent other than its owner, or its last update was refused. Verify only these units, each with a separate sub-agent. In ledger-updates.json write only them, and give each an entry whose local_checks holds only the verifier's own check as an object, never agent_id or wave: the owner stays the hunter.", ids.join(", "))
}

pub fn candidates_without_independent_check(ledger: &[Value]) -> Vec<String> {
    ledger
        .iter()
        .filter(|unit| unit["status"] == "candidate")
        .filter(|unit| {
            unit["local_checks"].as_array().is_none_or(|checks| checks.iter().all(|check| check["agent_id"] == unit["agent_id"]))
        })
        .filter_map(|unit| unit["coverage_id"].as_str().map(str::to_string))
        .collect()
}

pub fn defer_planned(ledger: &mut [Value], ids: &[String], reason: &str) {
    for unit in ledger {
        let listed = unit["coverage_id"].as_str().is_some_and(|id| ids.iter().any(|listed| listed == id));
        if listed && unit["status"] == "planned" {
            unit["status"] = json!("deferred");
            unit["unresolved"] = json!([reason]);
        }
    }
}

pub fn defer_candidates(ledger: &mut [Value], ids: &[String], reason: &str) -> usize {
    let mut deferred = 0;
    for unit in ledger {
        let listed = unit["coverage_id"].as_str().is_some_and(|id| ids.iter().any(|listed| listed == id));
        if listed && unit["status"] == "candidate" {
            unit["status"] = json!("deferred");
            unit["agent_id"] = Value::Null;
            unit["reviewed_paths"] = json!([]);
            unit["local_checks"] = json!([]);
            unit["result_fingerprints"] = json!([]);
            unit["unresolved"] = json!([reason]);
            deferred += 1;
        }
    }
    deferred
}
