use super::resume::resumable_phases;
use crate::providers::Settings;
use std::fs;
use std::path::Path;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use std::time::Instant;
use std::time::SystemTime;

const FOLDER_PREFIX: &str = "eliselab-runner-";
const DAY: u64 = 24 * 60 * 60;

pub const KEPT_DAYS: u64 = 14;

const KEPT_FOR: Duration = Duration::from_secs(KEPT_DAYS * DAY);
const EXPIRY_EVERY: Duration = Duration::from_secs(60 * 60);

pub(super) fn safe_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub(super) fn folder_name(scan_id: &str) -> String {
    format!("{FOLDER_PREFIX}{scan_id}")
}

pub(super) struct Places {
    private: Option<PathBuf>,
    pub(super) old: PathBuf,
}

impl Places {
    pub(super) fn of_this_computer() -> Places {
        if let Some(places) = debug_only_places() {
            return places;
        }
        let data = dirs::data_local_dir().filter(|folder| folder.is_absolute());
        Places { private: data.map(|folder| folder.join("elise-runner").join("work")), old: std::env::temp_dir() }
    }

    pub(super) fn new_folder(&self, scan_id: &str) -> PathBuf {
        self.private.as_ref().unwrap_or(&self.old).join(folder_name(scan_id))
    }

    pub(super) fn make_private(&self) -> Result<(), String> {
        let Some(root) = &self.private else {
            return Err("This runner found no data folder for your user, so it has nowhere private to put the work folder.".to_string());
        };
        let mut folders = fs::DirBuilder::new();
        folders.recursive(true);
        folders
            .create(root)
            .and_then(|()| only_for_the_person(root))
            .map_err(|e| format!("Could not make the private folder for work folders, {}: {e}", root.display()))
    }

    fn roots(&self) -> impl Iterator<Item = &PathBuf> {
        self.private.iter().chain(std::iter::once(&self.old))
    }

    pub(super) fn find(&self, scan_id: &str) -> Option<PathBuf> {
        self.roots().map(|root| root.join(folder_name(scan_id))).find(|folder| is_real_folder(folder))
    }

    fn folders(&self) -> Vec<(String, PathBuf)> {
        let entries = self.roots().filter_map(|root| fs::read_dir(root).ok()).flat_map(|entries| entries.flatten());
        entries
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
            .filter_map(|entry| {
                let name = entry.file_name().to_string_lossy().to_string();
                let scan_id = name.strip_prefix(FOLDER_PREFIX).filter(|id| safe_id(id))?.to_string();
                Some((scan_id, entry.path()))
            })
            .collect()
    }
}

#[cfg(debug_assertions)]
fn debug_only_places() -> Option<Places> {
    let set = |name: &str| std::env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from);
    let home = set("ELISE_RUNNER_HOME")?;
    let old = set("ELISE_RUNNER_OLD_WORK").unwrap_or_else(|| home.join("old-work"));
    Some(Places { private: Some(home.join("work")), old })
}

#[cfg(not(debug_assertions))]
fn debug_only_places() -> Option<Places> {
    None
}

#[cfg(unix)]
pub(super) fn only_for_the_person(folder: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(folder, fs::Permissions::from_mode(0o700))
}

#[cfg(not(unix))]
pub(super) fn only_for_the_person(_folder: &Path) -> std::io::Result<()> {
    Ok(())
}

pub(super) fn is_real_folder(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|found| found.is_dir())
}

fn lock_path(work: &Path) -> PathBuf {
    let name = work.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_default();
    work.with_file_name(format!("{name}.lock"))
}

pub(super) struct FolderLock {
    file: fs::File,
    path: PathBuf,
}

impl FolderLock {
    pub(super) fn hold(work: &Path) -> Option<FolderLock> {
        let path = lock_path(work);
        let file = fs::OpenOptions::new().create(true).truncate(false).write(true).open(&path).ok()?;
        file.try_lock().ok()?;
        still_there(&file).then_some(FolderLock { file, path })
    }
}

#[cfg(unix)]
fn still_there(file: &fs::File) -> bool {
    use std::os::unix::fs::MetadataExt;
    file.metadata().is_ok_and(|found| found.nlink() > 0)
}

#[cfg(not(unix))]
fn still_there(_file: &fs::File) -> bool {
    true
}

impl Drop for FolderLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
        let _ = self.file.unlock();
    }
}

fn in_use(work: &Path) -> bool {
    let Ok(file) = fs::OpenOptions::new().write(true).open(lock_path(work)) else {
        return false;
    };
    matches!(file.try_lock(), Err(fs::TryLockError::WouldBlock))
}

fn age(folder: &Path) -> Option<Duration> {
    let mut last_used = fs::symlink_metadata(folder).and_then(|found| found.modified()).ok()?;
    for entry in fs::read_dir(folder).ok()?.flatten() {
        if let Ok(changed) = entry.metadata().and_then(|found| found.modified()) {
            last_used = last_used.max(changed);
        }
    }
    Some(SystemTime::now().duration_since(last_used).unwrap_or_default())
}

fn expired(folder: &Path) -> bool {
    age(folder).is_some_and(|age| age > KEPT_FOR)
}

#[derive(Debug)]
pub enum NotRemoved {
    InUse,
    Failed(String),
}

fn delete_if(folder: &Path, wanted: impl Fn(&Path) -> bool) -> Result<(), NotRemoved> {
    let _lock = FolderLock::hold(folder).ok_or(NotRemoved::InUse)?;
    if !is_real_folder(folder) || !wanted(folder) {
        return Ok(());
    }
    fs::remove_dir_all(folder).map_err(|e| NotRemoved::Failed(e.to_string()))
}

fn remove_expired(places: &Places) {
    for (_, folder) in places.folders() {
        if expired(&folder) {
            let _ = delete_if(&folder, expired);
        }
    }
}

pub(super) fn remove_expired_now_and_then() {
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    let mut last = LAST.lock().expect("the time of the last clean-up is not poisoned");
    if last.is_none_or(|at| at.elapsed() >= EXPIRY_EVERY) {
        *last = Some(Instant::now());
        remove_expired(&Places::of_this_computer());
    }
}

pub struct KeptFolder {
    pub scan_id: String,
    pub path: PathBuf,
    pub done: Option<Vec<String>>,
    pub in_use: bool,
    pub days_left: u64,
}

pub fn work_folder(scan_id: &str) -> Option<PathBuf> {
    Places::of_this_computer().find(scan_id).filter(|_| safe_id(scan_id))
}

pub fn kept_folders(settings: &Settings) -> Vec<KeptFolder> {
    let places = Places::of_this_computer();
    remove_expired(&places);
    let mut folders: Vec<KeptFolder> = places
        .folders()
        .into_iter()
        .map(|(scan_id, path)| {
            let left = KEPT_FOR.saturating_sub(age(&path).unwrap_or_default());
            KeptFolder {
                done: resumable_phases(&scan_id, &path, settings).ok(),
                in_use: in_use(&path),
                days_left: left.as_secs().div_ceil(DAY),
                scan_id,
                path,
            }
        })
        .collect();
    folders.sort_by(|a, b| a.scan_id.cmp(&b.scan_id).then_with(|| a.path.cmp(&b.path)));
    folders
}

pub fn remove_kept(folder: &KeptFolder) -> Result<(), NotRemoved> {
    delete_if(&folder.path, |_| true)
}

pub(super) fn move_folder(from: &Path, to: &Path) -> std::io::Result<Moved> {
    if fs::rename(from, to).is_ok() {
        return Ok(Moved::Renamed);
    }
    if let Err(error) = copy_without_following_links(from, to) {
        let _ = fs::remove_dir_all(to);
        return Err(error);
    }
    Ok(Moved::Copied)
}

#[derive(Debug, PartialEq)]
pub(super) enum Moved {
    Renamed,
    Copied,
}

pub(super) fn copy_without_following_links(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_symlink() {
            copy_link(&entry.path(), &target)?;
        } else if kind.is_dir() {
            copy_without_following_links(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

#[cfg(unix)]
fn copy_link(from: &Path, to: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(fs::read_link(from)?, to)
}

#[cfg(not(unix))]
fn copy_link(_from: &Path, _to: &Path) -> std::io::Result<()> {
    Ok(())
}
