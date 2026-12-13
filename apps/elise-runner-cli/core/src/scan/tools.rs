use std::fs;
use std::path::Path;
use std::path::PathBuf;
use std::time::Duration;
use tokio::time::sleep;

pub(super) const BUSY_TRIES: u64 = 5;

pub(crate) async fn start_when_free<T>(mut start: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    for attempt in 1..BUSY_TRIES {
        match start() {
            Err(error) if error.kind() == std::io::ErrorKind::ExecutableFileBusy => sleep(Duration::from_millis(50 * attempt)).await,
            started => return started,
        }
    }
    start()
}

#[derive(Clone)]
pub struct Tools {
    pub claude: Option<PathBuf>,
    pub node: Option<PathBuf>,
    // The folder that holds `security-audit` and `security-audit-lite`.
    pub skills: PathBuf,
}

impl Tools {
    pub fn locate(skills: PathBuf) -> Tools {
        Tools { claude: find_claude(), node: find_node(), skills }
    }
}

// -----
// A program started from an app does not get the shell's PATH, so `claude` is looked for in
// the usual places and then asked of a login shell. The child gets the folder `claude` lives
// in on its PATH, because claude itself starts `node` from there.
// -----
#[cfg(windows)]
fn find_claude() -> Option<PathBuf> {
    crate::find::find_on_windows("claude")
}

#[cfg(not(windows))]
fn find_claude() -> Option<PathBuf> {
    let home = std::env::var("HOME").ok()?;
    let mut candidates: Vec<PathBuf> = vec![
        PathBuf::from(&home).join(".claude/local/claude"),
        PathBuf::from(&home).join(".local/bin/claude"),
        PathBuf::from(&home).join(".npm-global/bin/claude"),
        PathBuf::from("/opt/homebrew/bin/claude"),
        PathBuf::from("/usr/local/bin/claude"),
    ];
    if let Ok(versions) = fs::read_dir(PathBuf::from(&home).join(".nvm/versions/node")) {
        candidates.extend(versions.flatten().map(|v| v.path().join("bin/claude")));
    }
    if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
        return Some(found);
    }
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
    let output = std::process::Command::new(shell).args(["-ilc", "command -v claude"]).output().ok()?;
    let line = String::from_utf8_lossy(&output.stdout).lines().last()?.trim().to_string();
    let path = PathBuf::from(line);
    path.is_file().then_some(path)
}

// -----
// `node` is found the way `claude` is: in the usual places, nvm's folders last version first,
// then asked of a login shell.
// -----
#[cfg(windows)]
fn find_node() -> Option<PathBuf> {
    crate::find::find_on_windows("node")
}

#[cfg(not(windows))]
fn find_node() -> Option<PathBuf> {
    let home = std::env::var("HOME").ok()?;
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(versions) = fs::read_dir(PathBuf::from(&home).join(".nvm/versions/node")) {
        let mut found: Vec<PathBuf> = versions.flatten().map(|v| v.path().join("bin/node")).collect();
        found.sort();
        found.reverse();
        candidates.extend(found);
    }
    candidates.extend(["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"].map(PathBuf::from));
    if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
        return Some(found);
    }
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
    let output = std::process::Command::new(shell).args(["-ilc", "command -v node"]).output().ok()?;
    let line = String::from_utf8_lossy(&output.stdout).lines().last()?.trim().to_string();
    let path = PathBuf::from(line);
    path.is_file().then_some(path)
}

#[cfg(not(windows))]
pub(super) fn agent_path(bin_dir: &Path, _node: Option<&Path>) -> std::ffi::OsString {
    format!("{}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", bin_dir.display()).into()
}

#[cfg(windows)]
pub(super) fn agent_path(bin_dir: &Path, node: Option<&Path>) -> std::ffi::OsString {
    crate::find::windows_agent_path(bin_dir, node)
}

#[cfg(not(windows))]
pub(super) fn validator_path(_node: &Path) -> &'static str {
    "/usr/bin:/bin"
}

#[cfg(windows)]
pub(super) fn validator_path(node: &Path) -> std::ffi::OsString {
    crate::find::windows_validator_path(node)
}
