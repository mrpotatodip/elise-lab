use super::checks::CheckFailure;
use super::control::{Stop, STOPPED};
use super::diff_scope::changed_code_files;
use super::files::agent_text;
use super::job::Job;
use crate::routes::{add_changed_files, add_forgotten_routes, list_routes};
use serde_json::Value;
use std::fs;
use std::path::Path;

pub(super) const RECON_LIST_FILE: &str = "recon-list.json";

fn add_to_list(repo: &Path, list: &Path, scope_paths: &[String], changed: Option<&[String]>) -> std::io::Result<()> {
    let Some(mut map) = agent_text(list).and_then(|text| serde_json::from_str::<Value>(&text).ok()) else {
        return Ok(());
    };
    let scope = changed.unwrap_or(scope_paths);
    let routes = if changed.is_some_and(<[String]>::is_empty) { Vec::new() } else { list_routes(repo, scope)? };
    let added = add_forgotten_routes(&mut map, &routes) + changed.map_or(0, |files| add_changed_files(&mut map, files));
    if added == 0 {
        return Ok(());
    }
    fs::write(list, format!("{map:#}\n"))
}

pub(super) async fn add_routes_to_list(job: &Job, work: &Path, stop: &Stop) -> Result<(), CheckFailure> {
    let (repo, list, scope) = (work.join("repo"), work.join("out").join(RECON_LIST_FILE), job.scope_paths.clone());
    let changed = changed_code_files(job, work);
    let task = tokio::task::spawn_blocking(move || add_to_list(&repo, &list, &scope, changed.as_deref()));
    let added = tokio::select! {
        added = task => added.map_err(std::io::Error::other).and_then(|added| added),
        _ = stop.stopped() => return Err(CheckFailure::Environment(STOPPED.to_string())),
    };
    added.map_err(|e| CheckFailure::Environment(format!("This app could not add the routes it found to {RECON_LIST_FILE}: {e}")))
}
