use super::tree::is_alive;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Once;
use std::time::{Duration, SystemTime};

const RUN_PREFIX: &str = "eliselab-opencode-run-";
const CACHE_FOLDER: &str = "eliselab-opencode-cache";
const TOO_OLD: Duration = Duration::from_secs(24 * 60 * 60);

static NEXT: AtomicU32 = AtomicU32::new(0);
static SWEPT: Once = Once::new();

pub(super) struct Private {
    root: PathBuf,
    pub(super) home: PathBuf,
    pub(super) config: PathBuf,
    pub(super) data: PathBuf,
    pub(super) state: PathBuf,
    pub(super) cache: PathBuf,
}

impl Private {
    pub(super) fn create(label: &str) -> Result<Private, String> {
        let temp = std::env::temp_dir();
        SWEPT.call_once(|| sweep(&temp));
        let label: String = label.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).take(40).collect();
        let root = temp.join(format!("{RUN_PREFIX}{}-{}-{label}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst)));
        let private = Private {
            home: root.join("home"),
            config: root.join("config"),
            data: root.join("data"),
            state: root.join("state"),
            cache: temp.join(CACHE_FOLDER),
            root,
        };
        for folder in [&private.home, &private.config, &private.data, &private.state, &private.cache] {
            make_private_folder(folder).map_err(|e| format!("Could not make a private folder for opencode: {e}"))?;
        }
        Ok(private)
    }
}

impl Drop for Private {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn sweep(temp: &Path) {
    let Ok(entries) = fs::read_dir(temp) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(rest) = name.strip_prefix(RUN_PREFIX) else { continue };
        let owner_is_gone = rest.split('-').next().and_then(|pid| pid.parse::<u32>().ok()).is_some_and(|pid| !is_alive(pid));
        let is_old = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|time| SystemTime::now().duration_since(time).ok())
            .is_some_and(|age| age > TOO_OLD);
        if owner_is_gone || is_old {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(unix)]
fn make_private_folder(folder: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new().recursive(true).mode(0o700).create(folder)
}

#[cfg(not(unix))]
fn make_private_folder(folder: &Path) -> std::io::Result<()> {
    fs::create_dir_all(folder)
}
