use std::fs;
use std::path::Path;

// -----
// Takes out of the clone, at any depth, what a repository could use against this computer: a
// symlink (git keeps them, so `x -> ~/.ssh/id_ed25519` would let the agent read a file outside
// the clone) and the Agent's instruction files (a nested one is loaded when the agent reads that
// folder). `.git` is left alone. Links are never followed.
// -----
pub(super) fn strip_untrusted(dir: &Path, instruction_files: &[&str]) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let kind = entry.file_type()?;
        let name = entry.file_name();
        if kind.is_symlink() {
            fs::remove_file(&path)?;
        } else if instruction_files.iter().any(|n| name.to_string_lossy().eq_ignore_ascii_case(n)) {
            if kind.is_dir() {
                fs::remove_dir_all(&path)?;
            } else {
                fs::remove_file(&path)?;
            }
        } else if kind.is_dir() && name != ".git" {
            strip_untrusted(&path, instruction_files)?;
        }
    }
    Ok(())
}
