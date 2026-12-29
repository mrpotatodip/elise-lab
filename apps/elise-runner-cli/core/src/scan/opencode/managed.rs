use std::fs;
use std::io::{Error, ErrorKind};
use std::path::PathBuf;

const MANAGED_PREFERENCES: &str = "/Library/Managed Preferences";
const PREFERENCES_FILE: &str = "ai.opencode.managed.plist";

pub(super) enum Managed {
    Absent,
    Present(PathBuf),
    Unclear(PathBuf, Error),
}

pub(super) fn found() -> Managed {
    match found_in(&places()) {
        Managed::Absent => in_registry(),
        other => other,
    }
}

#[cfg(not(windows))]
fn in_registry() -> Managed {
    Managed::Absent
}

pub(super) fn found_in(places: &[PathBuf]) -> Managed {
    for place in places {
        match fs::symlink_metadata(place) {
            Ok(_) => return Managed::Present(place.clone()),
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Managed::Unclear(place.clone(), error),
        }
    }
    Managed::Absent
}

fn places() -> Vec<PathBuf> {
    let mut places = vec![
        PathBuf::from("/etc/opencode"),
        PathBuf::from("/Library/Application Support/opencode"),
        PathBuf::from(MANAGED_PREFERENCES).join(PREFERENCES_FILE),
    ];
    if let Ok(users) = fs::read_dir(MANAGED_PREFERENCES) {
        places.extend(users.flatten().map(|user| user.path().join(PREFERENCES_FILE)));
    }
    let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string());
    places.push(PathBuf::from(format!("{drive}\\ProgramData\\opencode")));
    places
}

#[cfg(windows)]
fn in_registry() -> Managed {
    let key = r"HKLM\SOFTWARE\Policies\opencode";
    match std::process::Command::new("reg").args(["query", key]).output() {
        Ok(output) if output.status.success() => Managed::Present(PathBuf::from(key)),
        Ok(_) => Managed::Absent,
        Err(error) => Managed::Unclear(PathBuf::from(key), error),
    }
}
