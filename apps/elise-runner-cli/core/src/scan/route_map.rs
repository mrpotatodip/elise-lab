use super::checks::CheckFailure;
use super::control::{Stop, STOPPED};
use super::fixes::agent_text;
use super::job::Job;
use crate::routes::{add_forgotten_routes, list_routes, ROUTE_LIST_FILE};
use serde_json::Value;
use std::fs;
use std::path::Path;

pub(super) const RECON_LIST_FILE: &str = "recon-list.json";

const ROUTE_NOTE: &str = " The app listed the routes it found in the code in route-list.json in the output directory. In recon-list.json, give each of them an entry whose surface is that route's surface text, copied exactly, or, when you leave one out on purpose, name it in a top-level routes_left_out array, like {\"surface\":\"<the route's surface text>\",\"reason\":\"<why it needs no review>\"}. The app adds an entry for every other route in that file. The list covers only some frameworks, so map the other entry points as you would without it.";

pub(super) fn route_note(job: &Job, work: &Path) -> &'static str {
    if job.new_flow && work.join("out").join(ROUTE_LIST_FILE).is_file() {
        ROUTE_NOTE
    } else {
        ""
    }
}

fn add_to_list(repo: &Path, list: &Path, scope_paths: &[String]) -> std::io::Result<()> {
    let Some(mut map) = agent_text(list).and_then(|text| serde_json::from_str::<Value>(&text).ok()) else {
        return Ok(());
    };
    if add_forgotten_routes(&mut map, &list_routes(repo, scope_paths)?) == 0 {
        return Ok(());
    }
    fs::write(list, format!("{map:#}\n"))
}

pub(super) async fn add_routes_to_list(job: &Job, work: &Path, stop: &Stop) -> Result<(), CheckFailure> {
    let (repo, list, scope) = (work.join("repo"), work.join("out").join(RECON_LIST_FILE), job.scope_paths.clone());
    let task = tokio::task::spawn_blocking(move || add_to_list(&repo, &list, &scope));
    let added = tokio::select! {
        added = task => added.map_err(std::io::Error::other).and_then(|added| added),
        _ = stop.stopped() => return Err(CheckFailure::Environment(STOPPED.to_string())),
    };
    added.map_err(|e| CheckFailure::Environment(format!("This app could not add the routes it found to {RECON_LIST_FILE}: {e}")))
}
