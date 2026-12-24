use crate::support;

use support::{job, Engine, Runner, CODE};

const CRASHES: [&str; 4] = ["phase=recon cost=1.5", "phase=hunt stop=crash", "phase=check", "phase=report"];
const PLAIN: [&str; 4] = ["phase=recon cost=1", "phase=hunt cost=1", "phase=check cost=1", "phase=report cost=1"];

fn paired(engine: &Engine) -> Runner {
    let runner = Runner::new(engine);
    let output = runner.run(&["pair", CODE, "--yes"], "");
    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    runner
}

#[test]
fn a_failed_scan_is_saved_in_the_private_folder_and_not_in_the_temp_folder() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    let stubs = runner.stub_tools(&["claude", "node"]);
    engine.queue_job(job("scan_40", CRASHES));

    let output = runner.run(&["run", "--once"], "");

    assert_eq!(output.code, 1, "{}{}", output.stdout, output.stderr);
    let saved = runner.work_root().join("eliselab-runner-scan_40");
    assert!(saved.join("checkpoint.json").is_file(), "{}", output.stdout);
    assert_eq!(std::fs::read_dir(&stubs.tmp).unwrap().count(), 0);
    #[cfg(unix)]
    for folder in [runner.work_root(), saved] {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&folder).unwrap().permissions().mode() & 0o777, 0o700, "{}", folder.display());
    }
    let env = std::fs::read_to_string(stubs.record.join("env.txt")).unwrap();
    assert!(env.lines().any(|line| line == "CLAUDE_CODE_DISABLE_CLAUDE_MDS=1"), "{env}");
}

#[test]
fn a_report_elise_kept_only_the_spend_of_leaves_the_work_folder() {
    let engine = Engine::start();
    let mut runner = paired(&engine);
    runner.stub_tools(&["claude", "node"]);
    engine.keep_only_spend();
    engine.queue_job(job("scan_41", PLAIN));

    let output = runner.run(&["run", "--once"], "");

    assert!(runner.work_root().join("eliselab-runner-scan_41").is_dir(), "{}{}", output.stdout, output.stderr);
    assert!(output.stdout.contains("only what it spent"), "{}{}", output.stdout, output.stderr);
}

#[cfg(unix)]
mod on_unix {
    use super::*;
    use std::path::{Path, PathBuf};
    use std::time::{Duration, SystemTime};

    fn saved(root: &Path, scan_id: &str) -> PathBuf {
        let folder = root.join(format!("eliselab-runner-{scan_id}"));
        std::fs::create_dir_all(folder.join("repo")).unwrap();
        std::fs::write(folder.join("repo/main.rs"), "fn main() {}").unwrap();
        std::fs::write(folder.join("agent.log"), "log").unwrap();
        folder
    }

    fn last_used(folder: &Path, days_ago: u64) {
        let then = SystemTime::now() - Duration::from_secs(days_ago * 24 * 60 * 60);
        let inside = std::fs::read_dir(folder).unwrap().map(|entry| entry.unwrap().path());
        for path in inside.filter(|path| !path.is_symlink()).chain([folder.to_path_buf()]) {
            std::fs::File::open(path).unwrap().set_modified(then).unwrap();
        }
    }

    fn held(folder: &Path) -> std::fs::File {
        let name = folder.file_name().unwrap().to_string_lossy().into_owned();
        let lock = std::fs::File::create(folder.with_file_name(format!("{name}.lock"))).unwrap();
        lock.try_lock().unwrap();
        lock
    }

    #[test]
    fn work_unused_for_more_than_14_days_is_removed_from_both_places_unless_in_use() {
        let engine = Engine::start();
        let mut runner = paired(&engine);
        let stubs = runner.stub_tools(&["claude", "node"]);
        let stale = [saved(&runner.work_root(), "stale"), saved(&stubs.tmp, "stale_before")];
        let recent = [saved(&runner.work_root(), "recent"), saved(&stubs.tmp, "recent_before")];
        let busy = saved(&runner.work_root(), "busy");
        let _lock = held(&busy);
        stale.iter().chain([&busy]).for_each(|folder| last_used(folder, 15));
        recent.iter().for_each(|folder| last_used(folder, 13));

        let output = runner.run(&["run", "--once"], "");

        assert_eq!(output.code, 6, "{}{}", output.stdout, output.stderr);
        assert_eq!(stale.map(|folder| folder.exists()), [false, false]);
        assert_eq!(recent.map(|folder| folder.exists()), [true, true]);
        assert!(busy.join("repo/main.rs").is_file(), "a folder in use is never removed");
    }

    #[test]
    fn work_list_shows_the_saved_work_of_both_places_and_work_remove_deletes_it() {
        let engine = Engine::start();
        let mut runner = paired(&engine);
        let stubs = runner.stub_tools(&["claude", "node"]);
        let new = saved(&runner.work_root(), "scan_new");
        let before = saved(&stubs.tmp, "scan_old");
        let other = saved(&runner.work_root(), "scan_other");

        let listed = runner.run(&["work", "list", "--json"], "");
        let unasked = runner.run(&["work", "remove", "scan_old", "--json"], "");
        let unknown = runner.run(&["work", "remove", "scan_none", "--yes", "--json"], "");

        let listed: serde_json::Value = serde_json::from_str(&listed.stdout).unwrap();
        assert_eq!(
            listed["folders"][0],
            serde_json::json!({ "scanId": "scan_new", "path": new.display().to_string(), "resumable": false, "phases": [], "inUse": false, "daysLeft": 14 })
        );
        assert_eq!(listed["folders"].as_array().unwrap().len(), 3, "{listed}");
        assert_eq!(unasked.code, 2, "{}", unasked.stdout);
        assert!(unasked.stdout.contains("needs_yes") && before.exists(), "{}", unasked.stdout);
        assert_eq!(unknown.code, 1);
        assert!(unknown.stdout.contains("folder_not_found"), "{}", unknown.stdout);

        let one = runner.run(&["work", "remove", "scan_old", "--yes"], "");

        assert_eq!(one.code, 0, "{}{}", one.stdout, one.stderr);
        assert!(!before.exists() && new.exists() && other.exists(), "only the named Scan's work goes");

        let all = runner.run(&["work", "remove", "--all", "--yes"], "");

        assert_eq!(all.code, 0, "{}{}", all.stdout, all.stderr);
        assert!(!new.exists() && !other.exists());
        assert!(runner.run(&["work", "list"], "").stdout.contains("No saved work"));
    }

    #[test]
    fn removing_saved_work_never_follows_a_link_out_of_it() {
        use std::os::unix::fs::symlink;
        let engine = Engine::start();
        let mut runner = paired(&engine);
        let stubs = runner.stub_tools(&["claude", "node"]);
        let outside = support::temp_home().join("outside");
        std::fs::create_dir(&outside).unwrap();
        std::fs::write(outside.join("mine.txt"), "mine").unwrap();
        let folder = saved(&runner.work_root(), "scan_links");
        symlink(&outside, folder.join("repo/out")).unwrap();
        symlink(outside.join("mine.txt"), folder.join("note")).unwrap();
        let posing = stubs.tmp.join("eliselab-runner-posing");
        symlink(&outside, &posing).unwrap();
        last_used(&outside, 30);

        let all = runner.run(&["work", "remove", "--all", "--yes", "--json"], "");

        assert_eq!(all.code, 0, "{}{}", all.stdout, all.stderr);
        assert!(!folder.exists());
        assert!(!all.stdout.contains("posing"), "a link is not saved work: {}", all.stdout);
        assert!(posing.is_symlink());
        assert_eq!(std::fs::read_to_string(outside.join("mine.txt")).unwrap(), "mine");
    }

    #[test]
    fn the_work_of_a_running_scan_cannot_be_removed() {
        let engine = Engine::start();
        let mut runner = paired(&engine);
        let stubs = runner.stub_tools(&["claude", "node"]);
        engine.queue_job(job("scan_41", ["phase=recon cost=1", "phase=hunt stop=wait", "phase=check", "phase=report"]));
        let running = runner.start(&["run", "--once"]);
        stubs.waiting_agent();

        let one = runner.run(&["work", "remove", "scan_41", "--yes", "--json"], "");
        let all = runner.run(&["work", "remove", "--all", "--yes"], "");
        let listed = runner.run(&["work", "list"], "");

        assert_eq!(one.code, 1, "{}{}", one.stdout, one.stderr);
        assert!(one.stdout.contains("in_use"), "{}", one.stdout);
        assert!(all.stdout.contains("scan_41") && all.stdout.contains("in use"), "{}", all.stdout);
        assert!(listed.stdout.contains("Scan scan_41: in use"), "{}", listed.stdout);
        assert!(stubs.work_folder("scan_41").join("agent-hunt.log").is_file());
        engine.cancel_job("scan_41");
        running.finish();
    }

    #[test]
    fn work_saved_in_the_temp_folder_by_an_earlier_runner_is_resumed_into_the_private_folder() {
        let engine = Engine::start();
        let mut runner = paired(&engine);
        let stubs = runner.stub_tools(&["claude", "node"]);
        engine.queue_job(job("scan_42", CRASHES));
        assert_eq!(runner.run(&["run", "--once"], "").code, 1);
        let before = stubs.tmp.join("eliselab-runner-scan_42");
        std::fs::rename(stubs.work_folder("scan_42"), &before).unwrap();
        let mut resumed: serde_json::Value = serde_json::from_str(&job("scan_43", PLAIN)).unwrap();
        resumed["resume"] = true.into();
        resumed["resumesScanId"] = "scan_42".into();

        let asked = runner.run(&["resume", "scan_42"], "");
        let lock = held(&before);
        engine.queue_job(resumed.to_string());
        let refused = runner.run(&["run", "--once"], "");
        drop(lock);
        engine.queue_job(resumed.to_string());
        let output = runner.run(&["run", "--once"], "");

        assert_eq!(asked.code, 0, "{}{}", asked.stdout, asked.stderr);
        assert_eq!(refused.code, 1, "{}", refused.stdout);
        assert!(refused.stdout.contains("in use"), "{}", refused.stdout);
        assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
        assert!(output.stdout.contains("the hunt phase started") && !output.stdout.contains("the recon phase"), "{}", output.stdout);
        assert!(!before.exists() && !stubs.work_folder("scan_43").exists(), "the work goes with the Scan that succeeded and was sent");
    }
}
