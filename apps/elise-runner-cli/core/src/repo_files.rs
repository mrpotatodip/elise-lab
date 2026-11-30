use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepoFile {
    pub path: String,
    pub bytes: u64,
    pub lines: Option<u64>,
    pub binary: bool,
}

pub struct RepoListing {
    pub files: Vec<RepoFile>,
    pub skipped: u64,
}

const COUNT_LINES_UP_TO_BYTES: u64 = 4_000_000;

pub fn list_files(repo: &Path) -> std::io::Result<RepoListing> {
    let root = fs::canonicalize(repo)?;
    fs::read_dir(&root)?;
    let mut files = Vec::new();
    let mut skipped = 0;
    walk(&root, &root, "", &mut files, &mut skipped);
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(RepoListing { files, skipped })
}

fn walk(root: &Path, dir: &Path, prefix: &str, files: &mut Vec<RepoFile>, skipped: &mut u64) {
    let Ok(entries) = fs::read_dir(dir) else {
        *skipped += 1;
        return;
    };
    for entry in entries {
        let Ok(entry) = entry else {
            *skipped += 1;
            continue;
        };
        let Ok(kind) = entry.file_type() else {
            *skipped += 1;
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        if kind.is_dir() {
            if name == ".git" {
                continue;
            }
            walk(root, &path, &format!("{prefix}{name}/"), files, skipped);
        } else if kind.is_file() {
            match fs::canonicalize(&path) {
                Ok(real) if !real.starts_with(root) => {}
                Ok(_) => match inspect(&path) {
                    Some((bytes, lines, binary)) => files.push(RepoFile { path: format!("{prefix}{name}"), bytes, lines, binary }),
                    None => *skipped += 1,
                },
                Err(_) => *skipped += 1,
            }
        }
    }
}

fn inspect(path: &Path) -> Option<(u64, Option<u64>, bool)> {
    let size = fs::metadata(path).ok()?.len();
    if size > COUNT_LINES_UP_TO_BYTES {
        return Some((size, None, false));
    }
    let mut file = File::open(path).ok()?;
    let mut block = [0u8; 65_536];
    let (mut bytes, mut newlines, mut last, mut first) = (0u64, 0u64, b'\n', true);
    loop {
        let read = file.read(&mut block).ok()?;
        if read == 0 {
            break;
        }
        let chunk = &block[..read];
        if first && chunk.iter().take(8000).any(|byte| *byte == 0) {
            return Some((size, None, true));
        }
        first = false;
        bytes += read as u64;
        newlines += chunk.iter().filter(|byte| **byte == b'\n').count() as u64;
        last = chunk[read - 1];
    }
    Some((bytes, Some(newlines + u64::from(last != b'\n')), false))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn clone_in(name: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let root = std::env::temp_dir().join(format!("eliselab-repofiles-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let repo = root.join("repo");
        fs::create_dir_all(repo.join("src")).unwrap();
        fs::create_dir_all(repo.join(".git")).unwrap();
        (root, repo)
    }

    #[test]
    fn files_are_listed_in_path_order_with_their_size_and_line_count() {
        let (root, repo) = clone_in("list");
        fs::write(repo.join("src/b.ts"), "one\ntwo\nthree").unwrap();
        fs::write(repo.join("a.txt"), "x\n").unwrap();
        fs::write(repo.join(".git/HEAD"), "ref").unwrap();
        fs::create_dir_all(repo.join("vendor/.git")).unwrap();
        fs::write(repo.join("vendor/.git/config"), "x").unwrap();

        let listing = list_files(&repo).unwrap();

        assert_eq!(
            listing.files,
            [
                RepoFile { path: "a.txt".into(), bytes: 2, lines: Some(1), binary: false },
                RepoFile { path: "src/b.ts".into(), bytes: 13, lines: Some(3), binary: false },
            ]
        );
        assert_eq!(listing.skipped, 0);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_root_that_cannot_be_read_is_an_error_and_an_unreadable_folder_is_counted() {
        use std::os::unix::fs::PermissionsExt;
        let (root, repo) = clone_in("unreadable");
        fs::write(repo.join("a.txt"), "x\n").unwrap();
        fs::create_dir_all(repo.join("locked")).unwrap();
        fs::set_permissions(repo.join("locked"), fs::Permissions::from_mode(0o000)).unwrap();

        let listing = list_files(&repo).unwrap();
        fs::set_permissions(repo.join("locked"), fs::Permissions::from_mode(0o755)).unwrap();

        assert_eq!(listing.files.len(), 1);
        assert_eq!(listing.skipped, 1);
        assert!(list_files(&root.join("missing")).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_very_large_file_is_listed_without_a_line_count() {
        let (root, repo) = clone_in("large");
        fs::write(repo.join("big.sql"), vec![b'a'; COUNT_LINES_UP_TO_BYTES as usize + 1]).unwrap();

        let files = list_files(&repo).unwrap().files;

        assert_eq!(files, [RepoFile { path: "big.sql".into(), bytes: COUNT_LINES_UP_TO_BYTES + 1, lines: None, binary: false }]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_symlink_and_a_file_behind_a_linked_folder_are_left_out() {
        let (root, repo) = clone_in("links");
        fs::write(root.join("secret.txt"), "private\n").unwrap();
        fs::create_dir_all(root.join("elsewhere")).unwrap();
        fs::write(root.join("elsewhere/inner.txt"), "private\n").unwrap();
        fs::write(repo.join("inside.txt"), "ok\n").unwrap();
        symlink(root.join("secret.txt"), repo.join("link.txt")).unwrap();
        symlink(repo.join("inside.txt"), repo.join("inside-link.txt")).unwrap();
        symlink(root.join("elsewhere"), repo.join("linked-dir")).unwrap();

        let paths: Vec<_> = list_files(&repo).unwrap().files.into_iter().map(|file| file.path).collect();

        assert_eq!(paths, ["inside.txt"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_binary_file_keeps_its_size_and_has_no_line_count() {
        let (root, repo) = clone_in("binary");
        fs::write(repo.join("logo.png"), [0x89, b'P', 0, 0, 1, b'\n']).unwrap();

        assert_eq!(list_files(&repo).unwrap().files, [RepoFile { path: "logo.png".into(), bytes: 6, lines: None, binary: true }]);
        let _ = fs::remove_dir_all(&root);
    }
}
