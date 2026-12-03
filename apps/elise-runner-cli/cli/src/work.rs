use crate::commands::{confirm, fail};
use crate::json;
use crate::store::settings_file;
use crate::Exit;
use elise_runner_core::providers::Settings;
use elise_runner_core::scan::{self, KeptFolder, NotRemoved, KEPT_DAYS};
use serde_json::{json, Value};

const LIST: &str = "elise work list";

pub fn state(folder: &KeptFolder) -> String {
    match &folder.done {
        _ if folder.in_use => "in use by a running Scan".to_string(),
        Some(done) if done.is_empty() => "can be resumed from the start".to_string(),
        Some(done) => format!("can be resumed after {}", done.join(", ")),
        None => "cannot be resumed (`elise resume` says why)".to_string(),
    }
}

pub fn kept() -> Vec<KeptFolder> {
    scan::kept_folders(&Settings::load(&settings_file()))
}

pub fn list(json: bool) -> Exit {
    let folders = kept();
    if folders.is_empty() {
        json::say(json, "No saved work on this computer.");
    }
    for folder in &folders {
        let left = if folder.in_use {
            String::new()
        } else {
            format!("; removed in {} {} unless resumed", folder.days_left, if folder.days_left == 1 { "day" } else { "days" })
        };
        json::say(json, &format!("Scan {}: {}{left}\n    {}", folder.scan_id, state(folder), folder.path.display()));
    }
    if json {
        let listed: Vec<Value> = folders
            .iter()
            .map(|folder| {
                json!({
                    "scanId": folder.scan_id,
                    "path": folder.path.display().to_string(),
                    "resumable": folder.done.is_some() && !folder.in_use,
                    "phases": folder.done.clone().unwrap_or_default(),
                    "inUse": folder.in_use,
                    "daysLeft": folder.days_left,
                })
            })
            .collect();
        return json::emit(Exit::Ok, json!({ "keptDays": KEPT_DAYS, "folders": listed }), None);
    }
    Exit::Ok
}

fn named(folders: Vec<KeptFolder>, wanted: &str) -> Result<Vec<KeptFolder>, Vec<String>> {
    let mut ids: Vec<String> = folders.iter().map(|folder| folder.scan_id.clone()).filter(|id| id.starts_with(wanted)).collect();
    ids.dedup();
    if ids.iter().any(|id| id == wanted) {
        ids.retain(|id| id == wanted);
    } else if wanted.len() < 8 {
        ids.clear();
    }
    if ids.len() > 1 {
        return Err(ids);
    }
    Ok(folders.into_iter().filter(|folder| ids.contains(&folder.scan_id)).collect())
}

fn shown(folders: &[&KeptFolder]) -> Value {
    folders.iter().map(|folder| json!({ "scanId": folder.scan_id, "path": folder.path.display().to_string() })).collect()
}

pub fn remove(scan_id: Option<&str>, yes: bool, interactive: bool, json: bool) -> Exit {
    if !yes && !interactive {
        let message = "`work remove` asks before it deletes saved work, and no question can be asked here. Add `--yes` to delete it.";
        return fail(json, Exit::Usage, "needs_yes", message, "elise work remove --yes");
    }
    let folders = kept();
    let chosen = match scan_id {
        None => folders,
        Some(wanted) => match named(folders, wanted) {
            Ok(found) if found.is_empty() => {
                let message = format!("No saved work on this computer matches `{wanted}`. `{LIST}` lists it.");
                return fail(json, Exit::Error, "folder_not_found", &message, LIST);
            }
            Ok(found) => found,
            Err(ids) => {
                let message = format!("`{wanted}` matches the saved work of several Scans: {}. Name one in full.", ids.join(", "));
                return fail(json, Exit::Usage, "ambiguous_folder", &message, LIST);
            }
        },
    };
    let question = match scan_id {
        Some(_) => format!("Delete the saved work of Scan {} for good? It can then not be resumed.", chosen[0].scan_id),
        None => format!("Delete all saved work ({} folders) for good? None of those Scans can then be resumed.", chosen.len()),
    };
    if !chosen.is_empty() && !yes && !confirm(&question) {
        return fail(json, Exit::Error, "declined", "Nothing was deleted.", LIST);
    }
    let (mut removed, mut busy, mut failed) = (Vec::new(), Vec::new(), Vec::new());
    for folder in &chosen {
        match scan::remove_kept(folder) {
            Ok(()) => {
                json::say(json, &format!("Removed the saved work of Scan {}.", folder.scan_id));
                removed.push(folder);
            }
            Err(NotRemoved::InUse) => {
                json::say(json, &format!("Scan {}'s work folder is in use, so it was left alone.", folder.scan_id));
                busy.push(folder);
            }
            Err(NotRemoved::Failed(why)) => {
                failed.push(format!("Could not remove {}: {why}", folder.path.display()));
            }
        }
    }
    if !failed.is_empty() {
        return fail(json, Exit::Error, "remove_failed", &failed.join("\n"), LIST);
    }
    if scan_id.is_some() && !busy.is_empty() {
        let message = format!("Scan {}'s work folder is in use, so it was not removed. Stop the Scan first.", busy[0].scan_id);
        return fail(json, Exit::Error, "in_use", &message, LIST);
    }
    if chosen.is_empty() {
        json::say(json, "No saved work on this computer.");
    }
    if json {
        return json::emit(Exit::Ok, json!({ "removed": shown(&removed), "inUse": shown(&busy) }), None);
    }
    Exit::Ok
}
