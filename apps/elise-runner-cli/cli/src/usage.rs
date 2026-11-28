use crate::access;
use crate::commands::{confirm, fail};
use crate::json;
use crate::repos::day;
use crate::store::Store;
use crate::usage_args::Request;
use crate::Exit;
use elise_runner_core::cli_usage::{self, AnthropicKey, Usage};
use elise_runner_core::engine_client::{Denied, Scope};
use serde_json::{json, Value};
use std::io::{IsTerminal, Read};

pub const KEY_VARIABLE: &str = "ELISE_ANTHROPIC_KEY";

pub async fn run(store: &Store, request: Request, interactive: bool) -> Exit {
    match request {
        Request::Usage { json } => usage(store, json).await,
        Request::BudgetSet { usd, json } => budget_set(store, usd, json).await,
        Request::KeyStatus { json } => key_status(store, json).await,
        Request::KeySet { json } => key_set(store, json).await,
        Request::KeyRemove { yes, json } => key_remove(store, yes, interactive, json).await,
    }
}

fn money(usd: f64) -> String {
    format!("${usd:.2}")
}

fn usage_text(usage: &Usage) -> Vec<String> {
    let budget = if usage.budget_applies == Some(false) && usage.budget_usd == 0.0 {
        "none applies (Scans use this Account's own key)".to_string()
    } else {
        money(usage.budget_usd)
    };
    vec![
        format!("Month:                     {}", usage.month),
        format!("Budget:                    {budget}"),
        format!("Spent this month:          {}", money(usage.spent_usd)),
        format!("Held by running Scans:     {}", money(usage.reserved_usd)),
        format!("Remaining:                 {}", money(usage.remaining_usd)),
        format!("Scans this month:          {}", usage.scans),
    ]
}

pub async fn usage(store: &Store, json: bool) -> Exit {
    let client = match access::client(store, Scope::Read, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let usage = match cli_usage::get_usage(&client).await {
        Ok(usage) => usage,
        Err(why) => return access::denied(json, why),
    };
    if json {
        return json::emit(Exit::Ok, json!({ "usage": usage }), None);
    }
    for line in usage_text(&usage) {
        println!("{line}");
    }
    Exit::Ok
}

async fn budget_set(store: &Store, usd: Option<f64>, json: bool) -> Exit {
    let client = match access::client(store, Scope::Admin, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let before = match cli_usage::get_usage(&client).await {
        Ok(usage) => usage,
        Err(why) => return access::denied(json, why),
    };
    if let Some(usd) = usd {
        let least = before.least_budget_usd();
        let most = before.allowance_usd;
        if usd < least || most.is_some_and(|most| usd > most) {
            let upper = most.map(|most| format!(" and {}", money(most))).unwrap_or_default();
            let message = format!(
                "The monthly budget must be between {}{upper}: at least what this month has already spent or holds for running Scans, and at most what this Account may set.",
                money(least)
            );
            return fail(json, Exit::Usage, "budget_out_of_range", &message, "elise usage");
        }
    }
    let after = match cli_usage::set_budget(&client, usd).await {
        Ok(usage) => usage,
        Err(why) => return access::denied(json, why),
    };
    json::say(json, &format!("The monthly budget is {}, was {}.", money(after.budget_usd), money(before.budget_usd)));
    if json {
        return json::emit(Exit::Ok, json!({ "usage": after, "previousBudgetUsd": before.budget_usd }), None);
    }
    Exit::Ok
}

fn key_json(key: &AnthropicKey) -> Value {
    json!({ "source": key.source, "lastFour": key.last_four, "updatedAt": key.updated_at })
}

fn key_text(key: &AnthropicKey) -> String {
    match (key.source.as_str(), &key.last_four) {
        ("account", Some(last_four)) => {
            let when = key.updated_at.as_deref().map(|at| format!(", saved {}", day(at))).unwrap_or_default();
            format!("This Account's own Anthropic key is in use (ends in {last_four}{when}).")
        }
        ("account", None) => "This Account's own Anthropic key is in use.".to_string(),
        _ => "Scans use the platform's key. No Anthropic key of this Account is saved.".to_string(),
    }
}

async fn key_status(store: &Store, json: bool) -> Exit {
    let client = match access::client(store, Scope::Admin, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let key = match cli_usage::get_key(&client).await {
        Ok(key) => key,
        Err(why) => return access::denied(json, why),
    };
    if json {
        return json::emit(Exit::Ok, json!({ "key": key_json(&key) }), None);
    }
    println!("{}", key_text(&key));
    Exit::Ok
}

fn read_key() -> Option<String> {
    let from_variable = std::env::var(KEY_VARIABLE).ok().map(|key| key.trim().to_string()).filter(|key| !key.is_empty());
    if from_variable.is_some() {
        return from_variable;
    }
    if std::io::stdin().is_terminal() {
        return None;
    }
    let mut text = String::new();
    std::io::stdin().read_to_string(&mut text).ok()?;
    Some(text.trim().to_string()).filter(|key| !key.is_empty())
}

async fn key_set(store: &Store, json: bool) -> Exit {
    let client = match access::client(store, Scope::Admin, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let Some(key) = read_key() else {
        let message = format!(
            "`key set` reads the key from standard input or {KEY_VARIABLE}, never from an argument. Pipe it in (`... | elise key set`) or set the variable."
        );
        return fail(json, Exit::Usage, "needs_key", &message, "elise key set --help");
    };
    if let Some(problem) = cli_usage::key_problem(&key) {
        return fail(json, Exit::Usage, "bad_key", &format!("{problem} Nothing was saved."), "elise key set --help");
    }
    let saved = match cli_usage::set_key(&client, &key).await {
        Ok(saved) => saved,
        Err(Denied::Refused(message)) => {
            return access::denied(json, Denied::Refused(message.replace(&key, "[the key]")));
        }
        Err(why) => return access::denied(json, why),
    };
    json::say(json, &key_text(&saved));
    if json {
        return json::emit(Exit::Ok, json!({ "key": key_json(&saved), "saved": true }), None);
    }
    Exit::Ok
}

async fn key_remove(store: &Store, yes: bool, interactive: bool, json: bool) -> Exit {
    let client = match access::client(store, Scope::Admin, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    if !yes && !interactive {
        let message = "`key remove` asks before it removes the key, and no question can be asked here. Add `--yes` to remove it.";
        return fail(json, Exit::Usage, "needs_yes", message, "elise key remove --yes");
    }
    if !yes && !confirm("Remove this Account's Anthropic key? Scans go back to the platform's key.") {
        return fail(json, Exit::Error, "declined", "Nothing was removed.", "elise key status");
    }
    let key = match cli_usage::remove_key(&client).await {
        Ok(key) => key,
        Err(why) => return access::denied(json, why),
    };
    json::say(json, &key_text(&key));
    if json {
        return json::emit(Exit::Ok, json!({ "key": key_json(&key), "removed": true }), None);
    }
    Exit::Ok
}
