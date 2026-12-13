use super::{check_line, chef_url, default_dirs, launch_agent_plist, LineRefused, Settings, LAUNCH_AGENT_LABEL};
use crate::store::TokenStore;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

pub enum LoginFailed {
    Refused,
    Unreachable(String),
    TokenNotSaved,
    NotWritten,
}

pub struct Installed {
    pub plist: PathBuf,
    pub log: PathBuf,
}

pub fn saved_settings(file: &Path) -> Option<Settings> {
    serde_json::from_str(&fs::read_to_string(file).ok()?).ok()
}

pub async fn mac_name() -> String {
    let asked = tokio::task::spawn_blocking(|| Command::new("hostname").output().ok()).await.ok().flatten();
    let said = asked.map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string());
    said.filter(|name| !name.is_empty()).unwrap_or_else(|| "Mac".to_string())
}

pub fn login_settings(saved: Option<Settings>, url: Option<String>, dirs: &[String], home: Option<&Path>) -> Result<Settings, String> {
    let url = url.or_else(|| saved.as_ref().map(|settings| settings.url.clone()));
    let Some(url) = url else { return Err("`chef login` needs Chef's address: --url <address>".to_string()) };
    let url = chef_url(&url)?;
    let given =
        dirs.iter().map(|dir| fs::canonicalize(dir).map_err(|_| format!("there is no folder `{dir}`"))).collect::<Result<Vec<_>, _>>()?;
    let dirs = match saved.as_ref().map(|settings| settings.dirs.clone()).filter(|dirs| !dirs.is_empty()) {
        _ if !given.is_empty() => given,
        Some(kept) => kept,
        None => home.map(default_dirs).unwrap_or_default(),
    };
    let helper_id = saved.map(|settings| settings.helper_id).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    Ok(Settings { url, helper_id, dirs })
}

pub async fn login(settings: &Settings, token: &str, tokens: &dyn TokenStore, file: &Path) -> Result<(), LoginFailed> {
    match check_line(settings, token, &mac_name().await).await {
        Ok(()) => {}
        Err(LineRefused::Token) => return Err(LoginFailed::Refused),
        Err(LineRefused::Unreachable(why)) => return Err(LoginFailed::Unreachable(why)),
    }
    tokens.save(token).map_err(|_| LoginFailed::TokenNotSaved)?;
    file.parent()
        .map_or(Ok(()), fs::create_dir_all)
        .and_then(|()| fs::write(file, serde_json::to_string_pretty(settings).unwrap_or_default()))
        .map_err(|_| LoginFailed::NotWritten)
}

pub fn install(test_library: Option<PathBuf>) -> Result<Installed, String> {
    let load_it = test_library.is_none();
    if load_it && !cfg!(target_os = "macos") {
        return Err("`chef install` adds a macOS launch agent; on this computer run `elise chef run` yourself".to_string());
    }
    let library = test_library.or_else(|| dirs::home_dir().map(|home| home.join("Library"))).ok_or("this computer has no home folder")?;
    let program = std::env::current_exe().map_err(|_| "elise cannot find its own path")?;
    let environment: Vec<(&str, String)> =
        ["PATH", "CLAUDE_CONFIG_DIR"].into_iter().filter_map(|name| std::env::var(name).ok().map(|value| (name, value))).collect();
    let log = library.join("Logs").join("elise-chef.log");
    let plist = library.join("LaunchAgents").join(format!("{LAUNCH_AGENT_LABEL}.plist"));
    let text = launch_agent_plist(&program.display().to_string(), &environment, &log.display().to_string());
    [log.parent(), plist.parent()]
        .into_iter()
        .flatten()
        .try_for_each(fs::create_dir_all)
        .and_then(|()| fs::write(&plist, text))
        .map_err(|_| format!("{} could not be written", plist.display()))?;
    private_file(&log).map_err(|_| format!("{} could not be made private", log.display()))?;
    if load_it {
        load(&plist)?;
    }
    Ok(Installed { plist, log })
}

#[cfg(unix)]
fn private_file(path: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
    fs::OpenOptions::new().create(true).append(true).mode(0o600).open(path)?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))
}

#[cfg(not(unix))]
fn private_file(_path: &Path) -> std::io::Result<()> {
    Ok(())
}

fn load(plist: &Path) -> Result<(), String> {
    let uid = Command::new("id").arg("-u").output().map_err(|_| "`id -u` did not run".to_string())?;
    let domain = format!("gui/{}", String::from_utf8_lossy(&uid.stdout).trim());
    let _ = Command::new("launchctl").arg("bootout").arg(format!("{domain}/{LAUNCH_AGENT_LABEL}")).output();
    let loaded = Command::new("launchctl").arg("bootstrap").arg(&domain).arg(plist).status();
    match loaded {
        Ok(status) if status.success() => Ok(()),
        _ => Err(format!("launchctl could not load {}", plist.display())),
    }
}
