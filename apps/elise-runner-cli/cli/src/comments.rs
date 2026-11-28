use crate::access;
use crate::commands::{confirm, fail};
use crate::comments_args::Request;
use crate::json;
use crate::repos::{day, print_table};
use crate::store::Store;
use crate::Exit;
use elise_runner_core::cli_comments::{self, Comment, Event};
use elise_runner_core::cli_results::{self, Filter};
use elise_runner_core::engine_client::{Denied, EngineClient, Scope};
use serde_json::{json, Value};

pub async fn run(store: &Store, request: Request, interactive: bool) -> Exit {
    match request {
        Request::Comments { finding, repo, json } => comments(store, &finding, repo.as_deref(), json).await,
        Request::Comment { finding, repo, message, json } => add(store, &finding, repo.as_deref(), &message, json).await,
        Request::CommentEdit { id, message, json } => edit(store, &id, &message, json).await,
        Request::CommentDelete { id, yes, json } => delete(store, &id, yes, interactive, json).await,
        Request::Signals { repo, json } => signals(store, repo.as_deref(), json).await,
        Request::SignalsDismiss { id, json } => dismiss(store, &id, json).await,
        Request::SignalsSettings { enabled, json } => settings(store, enabled, json).await,
    }
}

fn denied_as(json: bool, why: Denied, needed: Scope) -> Exit {
    match why {
        Denied::Scope { held, .. } => access::denied(json, Denied::Scope { needed, held }),
        other => access::denied(json, other),
    }
}

struct Named {
    repo: String,
    fingerprint: String,
    title: String,
}

impl Named {
    fn to_json(&self) -> Value {
        json!({ "repo": self.repo, "fingerprint": self.fingerprint, "title": self.title })
    }
}

fn short(fingerprint: &str) -> &str {
    fingerprint.get(..8).unwrap_or(fingerprint)
}

async fn finding(client: &EngineClient<'_>, text: &str, repo: Option<&str>, json: bool) -> Result<Named, Exit> {
    let wanted = text.trim().to_ascii_lowercase();
    if !(8..=64).contains(&wanted.len()) || !wanted.chars().all(|character| character.is_ascii_hexdigit()) {
        let message = format!(
            "`{text}` is not a finding. Give its fingerprint (64 hex digits) or a prefix of 8 or more: `elise findings --json` lists them."
        );
        return Err(fail(json, Exit::Usage, "bad_finding", &message, "elise findings"));
    }
    let url = match repo {
        Some(repo) => Some(access::repo(client, repo, json).await?.repo.url),
        None => None,
    };
    let rows = cli_results::findings_of_branches(client, &Filter { repo: url, ..Filter::default() })
        .await
        .map_err(|why| access::denied(json, why))?;
    let mut found: Vec<Named> = Vec::new();
    for row in rows {
        let Some(fingerprint) = row.fingerprint.filter(|fingerprint| fingerprint.starts_with(&wanted)) else { continue };
        if !found.iter().any(|known| known.repo == row.repo && known.fingerprint == fingerprint) {
            found.push(Named { repo: row.repo, fingerprint, title: row.title });
        }
    }
    match found.len() {
        0 => Err(fail(
            json,
            Exit::Error,
            "finding_not_found",
            &format!("No open finding matches `{text}`. `elise findings` lists them."),
            "elise findings",
        )),
        1 => Ok(found.remove(0)),
        count => {
            let mut message = format!("`{text}` matches {count} findings. Give more of the fingerprint, or add --repo:");
            let listed: Vec<Value> = found
                .iter()
                .map(|named| {
                    message.push_str(&format!("\n  {}  {}  {}", named.fingerprint, named.repo, named.title));
                    named.to_json()
                })
                .collect();
            Err(access::refuse_with(json, Exit::Usage, "ambiguous_finding", &message, "elise findings", listed))
        }
    }
}

fn comment_json(comment: &Comment) -> Value {
    json!({
        "id": comment.id,
        "authorName": comment.author_name,
        "body": comment.body,
        "createdAt": comment.created_at,
        "editedAt": comment.edited_at,
        "deletedAt": comment.deleted_at,
    })
}

fn event_json(event: &Event) -> Value {
    match event {
        Event::Comment(comment) => {
            let mut shown = comment_json(comment);
            shown["kind"] = json!("comment");
            shown
        }
        Event::Decision(decision) => json!({
            "kind": "decision",
            "id": decision.id,
            "actorName": decision.actor_name,
            "status": decision.status,
            "note": decision.note,
            "acceptedUntil": decision.accepted_until,
            "createdAt": decision.created_at,
        }),
    }
}

fn print_event(event: &Event) {
    match event {
        Event::Comment(comment) => {
            let who = comment.author_name.as_deref().unwrap_or("a team member");
            let edited = if comment.edited_at.is_some() { " (edited)" } else { "" };
            println!("{}  {who}  {}{edited}", day(&comment.created_at), comment.id);
            match (&comment.body, &comment.deleted_at) {
                (Some(body), None) => body.lines().for_each(|line| println!("  {line}")),
                _ => println!("  [deleted]"),
            }
        }
        Event::Decision(decision) => {
            let who = decision.actor_name.as_deref().unwrap_or("someone");
            let until = decision.accepted_until.as_deref().map(|at| format!(", until {}", day(at))).unwrap_or_default();
            println!("{}  decision: {}{until}  by {who}", day(&decision.created_at), decision.status.replace('_', " "));
            if let Some(note) = &decision.note {
                note.lines().for_each(|line| println!("  {line}"));
            }
        }
    }
}

async fn comments(store: &Store, text: &str, repo: Option<&str>, json: bool) -> Exit {
    let client = match access::client(store, Scope::Start, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let named = match finding(&client, text, repo, json).await {
        Ok(named) => named,
        Err(exit) => return exit,
    };
    let events = match cli_comments::thread(&client, &named.repo, &named.fingerprint).await {
        Ok(events) => events,
        Err(why) => return access::denied(json, why),
    };
    if json {
        let listed: Vec<Value> = events.iter().map(event_json).collect();
        return json::emit(Exit::Ok, json!({ "finding": named.to_json(), "events": listed }), None);
    }
    println!("{}  ({}, {})", named.title, named.repo, short(&named.fingerprint));
    if events.is_empty() {
        println!("No comments or decisions yet. Add one with `elise comment {} --message TEXT`.", short(&named.fingerprint));
    }
    events.iter().for_each(print_event);
    Exit::Ok
}

async fn add(store: &Store, text: &str, repo: Option<&str>, message: &str, json: bool) -> Exit {
    let client = match access::client(store, Scope::Start, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let named = match finding(&client, text, repo, json).await {
        Ok(named) => named,
        Err(exit) => return exit,
    };
    let added = match cli_comments::add(&client, &named.repo, &named.fingerprint, message).await {
        Ok(added) => added,
        Err(why) => return denied_as(json, why, Scope::Start),
    };
    json::say(json, &format!("Added comment {} to {}.", added.id, named.title));
    if json {
        return json::emit(Exit::Ok, json!({ "finding": named.to_json(), "comment": comment_json(&added) }), None);
    }
    Exit::Ok
}

fn comment_id(text: &str, json: bool) -> Result<String, Exit> {
    let id = text.trim().to_ascii_lowercase();
    if cli_comments::looks_like_id(&id) {
        return Ok(id);
    }
    let message = format!("`{text}` is not a comment ID. `elise comments <finding>` prints them.");
    Err(fail(json, Exit::Usage, "bad_comment_id", &message, "elise comments"))
}

async fn edit(store: &Store, text: &str, message: &str, json: bool) -> Exit {
    let id = match comment_id(text, json) {
        Ok(id) => id,
        Err(exit) => return exit,
    };
    let client = match access::client(store, Scope::Start, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let edited = match cli_comments::edit(&client, &id, message).await {
        Ok(edited) => edited,
        Err(why) => return denied_as(json, why, Scope::Start),
    };
    json::say(json, &format!("Edited comment {}.", edited.id));
    if json {
        return json::emit(Exit::Ok, json!({ "comment": comment_json(&edited) }), None);
    }
    Exit::Ok
}

async fn delete(store: &Store, text: &str, yes: bool, interactive: bool, json: bool) -> Exit {
    let id = match comment_id(text, json) {
        Ok(id) => id,
        Err(exit) => return exit,
    };
    if !yes && !interactive {
        let message = "`comment delete` asks before it deletes a comment, and no question can be asked here. Add `--yes` to delete it.";
        return fail(json, Exit::Usage, "needs_yes", message, "elise comment delete --yes");
    }
    let client = match access::client(store, Scope::Start, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    if !yes && !confirm(&format!("Delete comment {id} for good?")) {
        return fail(json, Exit::Error, "declined", "Nothing was deleted.", "elise comments");
    }
    let deleted = match cli_comments::delete(&client, &id).await {
        Ok(deleted) => deleted,
        Err(why) => return denied_as(json, why, Scope::Start),
    };
    json::say(json, &format!("Deleted comment {}.", deleted.id));
    if json {
        let shown = json!({ "comment": { "id": deleted.id, "deletedAt": deleted.deleted_at }, "deleted": true });
        return json::emit(Exit::Ok, shown, None);
    }
    Exit::Ok
}

async fn signals(store: &Store, repo: Option<&str>, json: bool) -> Exit {
    let client = match access::client(store, Scope::Start, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let target = match access::repo(&client, repo.unwrap_or("."), json).await {
        Ok(target) => target.repo,
        Err(exit) => return exit,
    };
    let found = match cli_comments::signals(&client, &target.url).await {
        Ok(found) => found,
        Err(why) => return access::denied(json, why),
    };
    if json {
        let listed: Vec<Value> = found
            .iter()
            .map(|signal| {
                json!({
                    "id": signal.id,
                    "kind": signal.kind,
                    "fingerprint": signal.fingerprint,
                    "relatedFingerprint": signal.related_fingerprint,
                    "probability": signal.probability,
                    "modelVersion": signal.model_version,
                    "createdAt": signal.created_at,
                })
            })
            .collect();
        return json::emit(Exit::Ok, json!({ "repo": { "id": target.id, "name": target.name() }, "signals": listed }), None);
    }
    if found.is_empty() {
        println!("No Signals for {}. They are hints, and none is open (or Signals are off).", target.name());
        return Exit::Ok;
    }
    let mut rows = vec![["KIND", "FINDING", "RELATED", "PROBABILITY", "ID"].map(String::from).to_vec()];
    for signal in &found {
        rows.push(vec![
            signal.kind.clone(),
            short(&signal.fingerprint).to_string(),
            signal.related_fingerprint.as_deref().map(short).unwrap_or("-").to_string(),
            format!("{:.2}", signal.probability),
            signal.id.clone(),
        ]);
    }
    print_table(&rows);
    Exit::Ok
}

async fn dismiss(store: &Store, text: &str, json: bool) -> Exit {
    let id = text.trim().to_ascii_lowercase();
    if !cli_comments::looks_like_id(&id) {
        let message = format!("`{text}` is not a Signal ID. `elise signals` prints them.");
        return fail(json, Exit::Usage, "bad_signal_id", &message, "elise signals");
    }
    let client = match access::client(store, Scope::Start, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    if let Err(why) = cli_comments::dismiss(&client, &id).await {
        return denied_as(json, why, Scope::Start);
    }
    json::say(json, &format!("Dismissed Signal {id}."));
    if json {
        return json::emit(Exit::Ok, json!({ "signalId": id, "dismissed": true }), None);
    }
    Exit::Ok
}

async fn settings(store: &Store, enabled: Option<bool>, json: bool) -> Exit {
    let client = match access::client(store, Scope::Admin, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let result = match enabled {
        Some(on) => cli_comments::set_enabled(&client, on).await,
        None => cli_comments::settings(&client).await,
    };
    let now = match result {
        Ok(now) => now,
        Err(why) => return denied_as(json, why, Scope::Admin),
    };
    let word = if now.enabled { "on" } else { "off" };
    let line = if enabled.is_some() { format!("Signals are now {word}.") } else { format!("Signals are {word}.") };
    json::say(json, &line);
    if json {
        return json::emit(Exit::Ok, json!({ "enabled": now.enabled, "changed": enabled.is_some() }), None);
    }
    Exit::Ok
}
