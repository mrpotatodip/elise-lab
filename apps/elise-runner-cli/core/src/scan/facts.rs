use super::answer::{from_the_root, in_repo};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

const BLOCKERS: [&str; 3] = ["server_code_absent", "db_procedure_absent", "deployment_config"];
const SHIFT: usize = 5;

pub(super) struct Decided {
    pub(super) status: &'static str,
    pub(super) row: &'static str,
    pub(super) facts: Value,
}

fn line_of(text: &str, at: usize) -> usize {
    text[..at].matches('\n').count() + 1
}

fn checked(repo: &Path, name: &str, fact: &Value) -> Result<Value, String> {
    let file = fact["file"].as_str().map(from_the_root).unwrap_or_default();
    let file = file.strip_prefix("repo/").filter(|rest| in_repo(repo, file).is_none() && in_repo(repo, rest).is_some()).unwrap_or(file);
    let quote = fact["quote"].as_str().map(str::trim).unwrap_or_default();
    let claimed = fact["line"].as_u64().unwrap_or(0) as usize;
    if quote.is_empty() || claimed == 0 {
        return Err(format!("{name} ({file}): a fact needs a file, a line and the exact quoted text."));
    }
    let Some(text) = in_repo(repo, file).filter(|found| found.is_file()).and_then(|found| fs::read_to_string(found).ok()) else {
        return Err(format!("{name}: {file} is not a file of the repository. Write paths from the repository's root."));
    };
    let lines: Vec<usize> = text.match_indices(quote).map(|(at, _)| line_of(&text, at)).collect();
    let line = if lines.contains(&claimed) {
        claimed
    } else if let [only] = lines.as_slice() {
        if only.abs_diff(claimed) > SHIFT {
            return Err(format!("{name}: the quote is at line {only} of {file}, not line {claimed}."));
        }
        *only
    } else if lines.is_empty() {
        return Err(format!("{name}: the quote is not in {file}. A quote that is not there does not count."));
    } else {
        return Err(format!("{name}: the quote is not at line {claimed} of {file}, and it occurs {} times.", lines.len()));
    };
    Ok(json!({ "file": file, "line": line, "quote": quote }))
}

fn optional(repo: &Path, name: &str, fact: &Value) -> Result<Value, String> {
    if fact.is_null() {
        return Ok(Value::Null);
    }
    checked(repo, name, fact)
}

fn named_repo(repo: &Path, given: &Value) -> Option<Value> {
    let name = given["name"].as_str().map(str::trim).filter(|name| !name.is_empty())?;
    let source = checked(repo, "missing.repo", given).ok()?;
    let quote = source["quote"].as_str()?;
    quote.contains(name).then(|| json!({ "name": name, "file": source["file"], "line": source["line"], "quote": quote }))
}

pub(super) fn decide(repo: &Path, given: &Value) -> Result<Decided, String> {
    let entry = optional(repo, "entry", &given["entry"])?;
    let reach = optional(repo, "reach", &given["reach"])?;
    let looked_for = given["guard"]["looked_for"].as_str().map(str::trim).unwrap_or_default();
    if looked_for.is_empty() {
        return Err(
            "guard: say which guard you looked for. Answer facts as {entry, reach, guard: {looked_for, found}, missing}.".to_string()
        );
    }
    let found = optional(repo, "guard.found", &given["guard"]["found"])?;
    let missing = match &given["missing"] {
        Value::Null => Value::Null,
        missing => {
            let blocker = missing["blocker"].as_str().filter(|blocker| BLOCKERS.contains(blocker));
            let what = missing["what"].as_str().map(str::trim).filter(|what| !what.is_empty());
            let (Some(blocker), Some(what)) = (blocker, what) else {
                return Err(format!("missing: needs a blocker of {} and what is missing.", BLOCKERS.join(", ")));
            };
            let mut missing = json!({ "blocker": blocker, "what": what });
            if let Some(named) = named_repo(repo, &given["missing"]["repo"]) {
                missing["repo"] = named;
            }
            missing
        }
    };
    let (status, row) = if entry.is_null() {
        ("rejected", "no_entry")
    } else if reach.is_null() {
        ("rejected", "no_reach")
    } else if !found.is_null() {
        ("rejected", "guarded")
    } else if !missing.is_null() {
        ("needs_validation", "blocked")
    } else {
        ("confirmed", "proven")
    };
    let facts = json!({ "entry": entry, "reach": reach, "guard": { "looked_for": looked_for, "found": found }, "missing": missing });
    Ok(Decided { status, row, facts })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;
    use std::path::PathBuf;

    fn repo(name: &str) -> PathBuf {
        let repo = std::env::temp_dir().join(format!("elise-facts-{name}-{}", std::process::id())).join("repo");
        let _ = fs::remove_dir_all(&repo);
        fs::create_dir_all(repo.join("src")).unwrap();
        let mut lines: Vec<String> = (1..=30).map(|n| format!("const filler{n} = {n};")).collect();
        lines[4] = "const name = req.body.name;".to_string();
        lines[9] = "db.query(\"select \" + name);".to_string();
        lines[14] = "if (!isAdmin(req)) throw new Error();".to_string();
        lines[19] = "dup();".to_string();
        lines[24] = "dup();".to_string();
        fs::write(repo.join("src/a.ts"), lines.join("\n") + "\n").unwrap();
        repo
    }

    fn fact(line: u64, quote: &str) -> Value {
        json!({"file": "src/a.ts", "line": line, "quote": quote})
    }

    fn facts() -> Value {
        json!({
            "entry": fact(5, "req.body.name"),
            "reach": fact(10, "db.query(\"select \" + name)"),
            "guard": {"looked_for": "an admin check before the query", "found": null},
            "missing": null
        })
    }

    fn with(mut base: Value, path: &str, value: Value) -> Value {
        let (first, rest) = path.split_once('.').unwrap_or((path, ""));
        if rest.is_empty() {
            base[first] = value;
        } else {
            base[first] = with(base[first].clone(), rest, value);
        }
        base
    }

    #[test]
    fn each_case_of_the_table_gives_its_status_and_names_its_row() {
        let missing = json!({"blocker": "deployment_config", "what": "The storage rule is not in the code."});
        let guard = json!({"looked_for": "an admin check", "found": fact(15, "isAdmin(req)")});
        let cases = [
            ("no entry", with(facts(), "entry", Value::Null), "rejected", "no_entry"),
            ("no reach", with(facts(), "reach", Value::Null), "rejected", "no_reach"),
            ("guard found", with(facts(), "guard", guard.clone()), "rejected", "guarded"),
            ("guard found beats a blocker", with(with(facts(), "guard", guard), "missing", missing.clone()), "rejected", "guarded"),
            ("blocker named", with(facts(), "missing", missing), "needs_validation", "blocked"),
            ("proven", facts(), "confirmed", "proven"),
        ];
        let repo = repo("table");
        for (name, given, status, row) in cases {
            let decided = decide(&repo, &given).unwrap_or_else(|why| panic!("{name}: {why}"));
            assert_eq!((decided.status, decided.row), (status, row), "{name}");
        }
    }

    #[test]
    fn the_same_facts_always_give_the_same_status() {
        let repo = repo("same");
        let first = decide(&repo, &facts()).unwrap();
        let second = decide(&repo, &facts()).unwrap();
        assert_eq!((first.status, first.row, first.facts), (second.status, second.row, second.facts));
    }

    #[test]
    fn a_quote_that_is_not_in_the_named_file_does_not_count() {
        let repo = repo("missing-quote");
        let cases = [
            with(facts(), "reach", fact(10, "db.query(\"drop table\")")),
            with(facts(), "reach", json!({"file": "src/nope.ts", "line": 10, "quote": "x"})),
            with(facts(), "entry", fact(5, "")),
            with(facts(), "guard.found", fact(15, "isOwner(req)")),
        ];
        for given in cases {
            let why = decide(&repo, &given).err().expect("the quote must be refused");
            assert!(why.contains("src/"), "{why}");
        }
    }

    #[test]
    fn a_small_line_shift_is_accepted_only_when_the_text_occurs_once() {
        let repo = repo("shift");
        let once = decide(&repo, &with(facts(), "entry", fact(7, "req.body.name"))).unwrap();
        assert_eq!(once.facts["entry"]["line"], 5);

        let twice = decide(&repo, &with(facts(), "entry", fact(21, "dup();")));
        assert!(twice.is_err());
        let far = decide(&repo, &with(facts(), "entry", fact(29, "req.body.name")));
        assert!(far.is_err());
    }

    #[test]
    fn a_path_with_repo_in_front_counts_as_the_same_path() {
        let repo = repo("path");
        let given = with(facts(), "entry", json!({"file": "repo/src/a.ts", "line": 5, "quote": "req.body.name"}));
        let decided = decide(&repo, &given).unwrap();
        assert_eq!(decided.facts["entry"]["file"], "src/a.ts");
    }

    #[test]
    fn an_answer_that_is_not_in_the_shape_is_refused() {
        let repo = repo("shape");
        let cases = [
            Value::Null,
            with(facts(), "guard", Value::Null),
            with(facts(), "guard.looked_for", json!("")),
            with(facts(), "missing", json!({"blocker": "no sandbox", "what": "x"})),
            with(facts(), "missing", json!({"blocker": "deployment_config", "what": ""})),
        ];
        for given in cases {
            assert!(decide(&repo, &given).is_err(), "{given}");
        }
    }
}
