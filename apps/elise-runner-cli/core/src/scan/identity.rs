use super::answer::{from_the_root, in_repo};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

pub(super) const CLASSES: [&str; 19] = [
    "injection",
    "access_control",
    "resource_and_file_handling",
    "cryptography_and_secrets",
    "business_logic",
    "feature_abuse_and_data_leakage",
    "chained_trust_boundaries",
    "absent_or_uneven_controls",
    "state_and_lifecycle",
    "web_protocol_and_auth",
    "resource_exhaustion",
    "memory_safety",
    "protocols_and_messaging",
    "cloud_and_deployment",
    "client_side",
    "ai_and_llm",
    "supply_chain",
    "data_isolation",
    "desktop_mobile_and_local_ipc",
];

pub(super) const QUOTE_MAX: usize = 500;
const FUNCTION_MAX: usize = 200;

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Scope {
    Function(String),
    Text(String),
}

#[derive(Clone, Debug)]
pub(super) struct Identity {
    pub(super) class: String,
    pub(super) file: String,
    pub(super) scope: Scope,
    pub(super) code: Option<String>,
}

impl Identity {
    fn key(&self) -> (&str, &str, &Scope) {
        (&self.class, &self.file, &self.scope)
    }

    pub(super) fn to_json(&self) -> Value {
        let mut identity = json!({ "class": self.class, "file": self.file });
        match &self.scope {
            Scope::Function(name) => {
                identity["function"] = json!(name);
                if let Some(code) = &self.code {
                    identity["quote"] = json!(code);
                }
            }
            Scope::Text(quote) => identity["quote"] = json!(quote),
        }
        identity
    }
}

impl PartialEq for Identity {
    fn eq(&self, other: &Self) -> bool {
        self.key() == other.key()
    }
}

impl Eq for Identity {}

impl PartialOrd for Identity {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Identity {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.key().cmp(&other.key())
    }
}

pub(super) fn squashed(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn sink_file(record: &Value) -> Option<String> {
    let steps = record["trace"].as_array()?;
    let sink = steps.iter().rev().find(|step| step["kind"] == "sink").or(steps.last())?;
    sink["file"].as_str().map(|file| from_the_root(file).to_string())
}

pub(super) fn identity_of(repo: &Path, record: &Value) -> Result<Identity, String> {
    let class = record["class"].as_str().map(str::trim).unwrap_or_default();
    if !CLASSES.contains(&class) {
        return Err(format!("class must be one of {}", CLASSES.join(", ")));
    }
    let file = sink_file(record).ok_or("the trace needs a sink to say which file the problem is in")?;
    let function = record["function"].as_str().map(str::trim).filter(|name| !name.is_empty());
    let quote = squashed(record["quote"].as_str().unwrap_or_default());
    let in_the_file = |quote: &str| {
        let text = in_repo(repo, &file).filter(|found| found.is_file()).and_then(|found| fs::read_to_string(found).ok());
        text.is_some_and(|text| squashed(&text).contains(quote))
    };
    let (scope, code) = if let Some(name) = function {
        if name.chars().count() > FUNCTION_MAX {
            return Err(format!("function is at most {FUNCTION_MAX} characters"));
        }
        let code = Some(quote).filter(|quote| !quote.is_empty() && quote.chars().count() <= QUOTE_MAX && in_the_file(quote));
        (Scope::Function(name.to_string()), code)
    } else {
        if quote.is_empty() {
            return Err(
                "a record names the function that holds the problem, or, outside any function, quotes the code in quote".to_string()
            );
        }
        if quote.chars().count() > QUOTE_MAX {
            return Err(format!("quote is at most {QUOTE_MAX} characters"));
        }
        if !in_the_file(&quote) {
            return Err(format!("the quote is not in {file}. Quote the code exactly."));
        }
        (Scope::Text(quote), None)
    };
    Ok(Identity { class: class.to_string(), file, scope, code })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn repo(name: &str) -> PathBuf {
        let repo = std::env::temp_dir().join(format!("elise-identity-{name}-{}", std::process::id())).join("repo");
        let _ = fs::remove_dir_all(&repo);
        fs::create_dir_all(repo.join("src")).unwrap();
        fs::write(repo.join("src/a.ts"), "function save(x) {\n  db.query(\"select \" + x);\n}\ndb.query(\"top \" + y);\n").unwrap();
        repo
    }

    fn record(class: &str, extra: Value) -> Value {
        let mut record = json!({
            "fingerprint": "fp-1", "class": class,
            "trace": [{"kind": "entrypoint", "file": "src/a.ts", "line": 1}, {"kind": "sink", "file": "src/a.ts", "line": 2}],
        });
        for (name, value) in extra.as_object().unwrap() {
            record[name] = value.clone();
        }
        record
    }

    fn joined(repo: &Path, one: &Value, two: &Value) -> bool {
        identity_of(repo, one).unwrap() == identity_of(repo, two).unwrap()
    }

    #[test]
    fn the_same_class_file_and_function_are_one_identity() {
        let repo = repo("same");
        let one = record("injection", json!({"function": "save"}));
        let mut two = record("injection", json!({"function": "save"}));
        two["trace"][1]["line"] = json!(3);
        assert!(joined(&repo, &one, &two));
    }

    #[test]
    fn another_class_file_or_function_keeps_records_apart() {
        let repo = repo("apart");
        fs::write(repo.join("src/b.ts"), "function save(x) {}\n").unwrap();
        let base = record("injection", json!({"function": "save"}));
        let other_class = record("access_control", json!({"function": "save"}));
        let other_function = record("injection", json!({"function": "load"}));
        let mut other_file = base.clone();
        other_file["trace"][1]["file"] = json!("src/b.ts");
        other_file["trace"][1]["line"] = json!(1);
        for other in [other_class, other_function, other_file] {
            assert!(!joined(&repo, &base, &other), "{other}");
        }
    }

    #[test]
    fn a_path_with_repo_in_front_is_the_same_file() {
        let repo = repo("prefix");
        let one = record("injection", json!({"function": "save"}));
        let mut two = one.clone();
        two["trace"][1]["file"] = json!("./src/a.ts");
        assert!(joined(&repo, &one, &two));
    }

    #[test]
    fn outside_a_function_the_quoted_text_decides() {
        let repo = repo("text");
        let top = record("injection", json!({"quote": "db.query(\"top \" + y);"}));
        let top_again = record("injection", json!({"quote": "db.query(\"top \"  +  y);"}));
        let inside = record("injection", json!({"quote": "db.query(\"select \" + x);"}));
        let named = record("injection", json!({"function": "save"}));
        assert!(joined(&repo, &top, &top_again), "spaces inside a quote do not matter");
        assert!(!joined(&repo, &top, &inside));
        assert!(!joined(&repo, &inside, &named), "a quote never joins a function");
    }

    #[test]
    fn a_quote_that_is_not_in_the_file_is_refused() {
        let repo = repo("missing-quote");
        let refused = identity_of(&repo, &record("injection", json!({"quote": "eval(input)"}))).unwrap_err();
        assert!(refused.contains("not in src/a.ts"), "{refused}");
    }

    #[test]
    fn a_record_needs_a_class_of_the_list() {
        let repo = repo("class");
        let mut none = record("injection", json!({"function": "save"}));
        none.as_object_mut().unwrap().remove("class");
        for bad in [none, record("sql", json!({"function": "save"}))] {
            let refused = identity_of(&repo, &bad).unwrap_err();
            assert!(refused.contains("class") && refused.contains("access_control"), "{refused}");
        }
    }

    #[test]
    fn a_record_needs_a_function_or_a_quote() {
        let repo = repo("scope");
        let refused = identity_of(&repo, &record("injection", json!({}))).unwrap_err();
        assert!(refused.contains("function") && refused.contains("quote"), "{refused}");
    }

    #[test]
    fn nested_overloaded_and_same_named_functions_are_told_apart_by_their_written_name() {
        let repo = repo("names");
        let names = ["outer", "outer.inner", "send(int)", "send(String)", "save#1", "save#2"];
        let keys: Vec<Identity> =
            names.iter().map(|name| identity_of(&repo, &record("injection", json!({"function": name}))).unwrap()).collect();
        for (at, key) in keys.iter().enumerate() {
            assert_eq!(keys.iter().filter(|other| *other == key).count(), 1, "{} joined another", names[at]);
        }
        let spaced = record("injection", json!({"function": "  send( int )  "}));
        let written = record("injection", json!({"function": "send(int)"}));
        assert!(!joined(&repo, &spaced, &written), "only spaces between words are folded, so a name is written one way");
        let doubled = record("injection", json!({"function": "send(int)  "}));
        assert!(joined(&repo, &doubled, &written), "spaces around a name do not matter");
    }

    #[test]
    fn a_function_record_also_sends_its_squashed_quote_and_the_quote_never_changes_the_match() {
        let repo = repo("function-quote");
        let one = record("injection", json!({"function": "save", "quote": "db.query(\"select \"  + x);"}));
        let other = record("injection", json!({"function": "save", "quote": "db.query(\"top \" + y);"}));
        assert_eq!(
            identity_of(&repo, &one).unwrap().to_json(),
            json!({"class": "injection", "file": "src/a.ts", "function": "save", "quote": "db.query(\"select \" + x);"})
        );
        assert!(joined(&repo, &one, &other), "the code a function holds does not make a second Finding");
    }

    #[test]
    fn a_function_quote_that_is_not_in_the_file_is_left_out() {
        let repo = repo("function-quote-missing");
        let given = record("injection", json!({"function": "save", "quote": "eval(input)"}));
        assert_eq!(identity_of(&repo, &given).unwrap().to_json(), json!({"class": "injection", "file": "src/a.ts", "function": "save"}));
    }

    #[test]
    fn the_identity_is_saved_with_its_scope() {
        let repo = repo("json");
        let function = identity_of(&repo, &record("injection", json!({"function": "save"}))).unwrap();
        let text = identity_of(&repo, &record("injection", json!({"quote": "db.query(\"top \" + y);"}))).unwrap();
        assert_eq!(function.to_json(), json!({"class": "injection", "file": "src/a.ts", "function": "save"}));
        assert_eq!(text.to_json(), json!({"class": "injection", "file": "src/a.ts", "quote": "db.query(\"top \" + y);"}));
    }

    fn match_key(identity: &Identity) -> String {
        let (function, quote) = match &identity.scope {
            Scope::Function(name) => (json!(name), Value::Null),
            Scope::Text(quote) => (Value::Null, json!(quote)),
        };
        json!([identity.class, identity.file, function, quote]).to_string()
    }

    #[test]
    fn the_class_list_and_the_match_key_are_the_ones_the_engine_reads() {
        let shared: Value =
            serde_json::from_str(include_str!("../../../../../packages/contracts/fixtures/finding-identity/cases.json")).unwrap();
        let classes: Vec<&str> = shared["classes"].as_array().unwrap().iter().map(|class| class.as_str().unwrap()).collect();
        assert_eq!(CLASSES.to_vec(), classes);

        let repo = repo("shared");
        fs::write(repo.join(shared["file"].as_str().unwrap()), shared["fileText"].as_str().unwrap()).unwrap();
        for case in shared["cases"].as_array().unwrap() {
            let answer = record("injection", case["answer"].clone());
            let name = case["name"].as_str().unwrap();
            match identity_of(&repo, &answer) {
                Ok(identity) => {
                    assert_eq!(identity.to_json(), case["sent"], "{name}");
                    assert_eq!(Some(match_key(&identity)), case["key"].as_str().map(str::to_string), "{name}");
                }
                Err(_) => assert!(case["sent"].is_null(), "{name}"),
            }
        }
    }
}
