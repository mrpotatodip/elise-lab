use tokio::process::{Child, Command};

#[cfg(unix)]
pub(super) fn in_own_group(command: &mut Command) {
    command.process_group(0);
}

#[cfg(not(unix))]
pub(super) fn in_own_group(_command: &mut Command) {}

pub(super) struct Tree(Option<u32>);

impl Tree {
    pub(super) fn of(child: &Child) -> Tree {
        Tree(child.id())
    }

    pub(super) fn end(&self) {
        if let Some(pid) = self.0 {
            end_tree(pid);
        }
    }
}

impl Drop for Tree {
    fn drop(&mut self) {
        self.end();
    }
}

#[cfg(unix)]
fn end_tree(pid: u32) {
    let Ok(group) = i32::try_from(pid) else { return };
    unsafe {
        libc::kill(-group, libc::SIGKILL);
    }
}

#[cfg(not(unix))]
fn end_tree(pid: u32) {
    let ended = std::process::Command::new("taskkill")
        .args(["/F", "/T", "/PID", &pid.to_string()])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
    drop(ended);
}

#[cfg(unix)]
pub(super) fn is_alive(pid: u32) -> bool {
    let Ok(pid) = i32::try_from(pid) else { return false };
    let found = unsafe { libc::kill(pid, 0) } == 0;
    found || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(not(unix))]
pub(super) fn is_alive(_pid: u32) -> bool {
    true
}
