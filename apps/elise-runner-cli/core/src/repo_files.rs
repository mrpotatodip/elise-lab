use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepoFile {
    pub path: String,
    pub bytes: u64,
    pub lines: Option<u64>,
}

pub fn list_files(repo: &Path) -> Vec<RepoFile> {
    let Ok(root) = fs::canonicalize(repo) else {
        return Vec::new();
    };
    let mut files = Vec::new();
    walk(&root, &root, "", &mut files);
    files.sort_by(|a, b| a.path.cmp(&b.path));
    files
}

fn walk(root: &Path, dir: &Path, prefix: &str, files: &mut Vec<RepoFile>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        if kind.is_dir() {
            if prefix.is_empty() && name == ".git" {
                continue;
            }
            walk(root, &path, &format!("{prefix}{name}/"), files);
        } else if kind.is_file() && fs::canonicalize(&path).is_ok_and(|real| real.starts_with(root)) {
            if let Some((bytes, lines)) = inspect(&path) {
                files.push(RepoFile { path: format!("{prefix}{name}"), bytes, lines });
            }
        }
    }
}

fn inspect(path: &Path) -> Option<(u64, Option<u64>)> {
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
            return Some((fs::metadata(path).ok()?.len(), None));
        }
        first = false;
        bytes += read as u64;
        newlines += chunk.iter().filter(|byte| **byte == b'\n').count() as u64;
        last = chunk[read - 1];
    }
    Some((bytes, Some(newlines + u64::from(last != b'\n'))))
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

        let files = list_files(&repo);

        assert_eq!(
            files,
            [RepoFile { path: "a.txt".into(), bytes: 2, lines: Some(1) }, RepoFile { path: "src/b.ts".into(), bytes: 13, lines: Some(3) },]
        );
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

        let paths: Vec<_> = list_files(&repo).into_iter().map(|file| file.path).collect();

        assert_eq!(paths, ["inside.txt"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_binary_file_keeps_its_size_and_has_no_line_count() {
        let (root, repo) = clone_in("binary");
        fs::write(repo.join("logo.png"), [0x89, b'P', 0, 0, 1, b'\n']).unwrap();

        assert_eq!(list_files(&repo), [RepoFile { path: "logo.png".into(), bytes: 6, lines: None }]);
        let _ = fs::remove_dir_all(&root);
    }
}
