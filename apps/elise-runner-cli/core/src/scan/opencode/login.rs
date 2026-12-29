use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

const LOGIN_FILE: &str = "auth.json";

fn people_data_folder() -> Option<PathBuf> {
    let set = |name: &str| std::env::var_os(name).map(PathBuf::from).filter(|folder| folder.is_absolute());
    set("XDG_DATA_HOME").or_else(|| dirs::home_dir().map(|home| home.join(".local").join("share"))).map(|folder| folder.join("opencode"))
}

pub(super) fn hand_over(provider: &str, private_data: &Path) -> Result<(), String> {
    match people_data_folder() {
        Some(folder) => hand_over_from(&folder.join(LOGIN_FILE), provider, private_data),
        None => Ok(()),
    }
}

pub(super) fn hand_over_from(logins: &Path, provider: &str, private_data: &Path) -> Result<(), String> {
    let Some(Value::Object(all)) = fs::read_to_string(logins).ok().and_then(|text| serde_json::from_str(&text).ok()) else {
        return Ok(());
    };
    let Some((_, login)) = all.iter().find(|(name, _)| name.trim_end_matches('/') == provider) else {
        return Ok(());
    };
    let folder = private_data.join("opencode");
    fs::create_dir_all(&folder).map_err(|e| format!("Could not make opencode's private data folder: {e}"))?;
    write_private(&folder.join(LOGIN_FILE), &json!({ provider: login }).to_string())
        .map_err(|e| format!("Could not hand opencode its login: {e}"))
}

#[cfg(unix)]
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(path)?.write_all(text.as_bytes())
}

#[cfg(not(unix))]
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    fs::write(path, text)
}
