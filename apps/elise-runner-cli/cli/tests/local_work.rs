use crate::support;

use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Command;
use support::{repo_json, Engine, Output, Runner, RUNNER_ID};

const WIDGETS: &str = "a1111111-1111-4111-8111-111111111111";

struct Checkout(PathBuf);

impl Checkout {
    fn pushed() -> Checkout {
        let checkout = Checkout(support::temp_home());
        checkout.git(&["init", "-q", "-b", "feature"]);
        checkout.git(&["remote", "add", "origin", "git@github.com:acme/widgets.git"]);
        checkout.write("app.js", "one\n");
        checkout.commit();
        checkout.git(&["update-ref", "refs/remotes/origin/feature", "HEAD"]);
        checkout
    }

    fn git(&self, args: &[&str]) {
        let done = Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
            .args(["-c", "core.hooksPath=no-hooks"])
            .args(args)
            .current_dir(&self.0)
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_INDEX_FILE")
            .env_remove("GIT_PREFIX")
            .output()
            .expect("git runs");
        assert!(done.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&done.stderr));
    }

    fn write(&self, name: &str, text: &str) {
        std::fs::write(self.0.join(name), text).unwrap();
    }

    fn commit(&self) {
        self.git(&["add", "-A"]);
        self.git(&["commit", "-q", "-m", "work"]);
    }
}

fn seeded(checkout: &Checkout) -> (Engine, Runner) {
    let engine = Engine::start();
    engine.add_repo(repo_json(WIDGETS, "github", None, "acme/widgets"));
    engine.add_runner(RUNNER_ID, "build-box", "connected");
    let mut runner = Runner::new(&engine);
    runner.env.push(("ELISE_TOKEN", engine.grant_cli_access("start")));
    runner.cwd = Some(checkout.0.clone());
    (engine, runner)
}

fn json_of(output: &Output) -> Value {
    serde_json::from_str(&output.stdout).unwrap_or_else(|why| panic!("{why}: {}{}", output.stdout, output.stderr))
}

#[test]
fn scan_of_this_checkout_warns_about_work_that_is_not_pushed_and_still_starts() {
    let checkout = Checkout::pushed();
    checkout.write("app.js", "two\n");
    checkout.commit();
    checkout.write("app.js", "three\n");
    let (engine, runner) = seeded(&checkout);

    let output = runner.run(&["scan", ".", "--yes", "--json"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    for words in ["Warning", "1 commit on `feature` is not pushed", "Changes that are not committed: app.js"] {
        assert!(output.stderr.contains(words), "{words}: {}", output.stderr);
    }
    assert_eq!(json_of(&output)["ok"], json!(true));
    assert_eq!(engine.scan_posts().len(), 1);
}

#[test]
fn with_require_pushed_work_that_is_not_pushed_starts_nothing_and_is_named() {
    let committed: fn(&Checkout) = |checkout| {
        checkout.write("app.js", "two\n");
        checkout.commit();
    };
    let edited: fn(&Checkout) = |checkout| checkout.write("app.js", "two\n");
    let staged: fn(&Checkout) = |checkout| {
        checkout.write("new.js", "new\n");
        checkout.git(&["add", "new.js"]);
    };
    let new_branch: fn(&Checkout) = |checkout| checkout.git(&["switch", "-q", "-c", "elise-fix/abc"]);
    for (change, words) in [
        (committed, "1 commit on `feature` is not pushed"),
        (edited, "Changes that are not committed: app.js"),
        (staged, "Changes that are not committed: new.js"),
        (new_branch, "Branch `elise-fix/abc` is not on origin"),
    ] {
        let checkout = Checkout::pushed();
        change(&checkout);
        let (engine, runner) = seeded(&checkout);

        let output = runner.run(&["scan", ".", "--require-pushed", "--yes", "--json"], "");

        assert_eq!(output.code, 1, "{words}: {}{}", output.stdout, output.stderr);
        let failed = json_of(&output);
        assert_eq!(failed["error"]["code"], "work_not_pushed", "{words}");
        let message = failed["error"]["message"].as_str().unwrap();
        assert!(message.contains("Nothing was started") && message.contains(words), "{words}: {message}");
        assert!(engine.scan_posts().is_empty() && engine.repo_posts().is_empty(), "{words}");
    }
}

#[test]
fn untracked_files_are_mentioned_and_never_stop_a_scan() {
    let checkout = Checkout::pushed();
    checkout.write("notes.txt", "loose\n");
    let (engine, runner) = seeded(&checkout);

    let output = runner.run(&["scan", ".", "--require-pushed", "--yes"], "");

    assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
    assert!(output.stderr.contains("Untracked files are not part of a Scan."), "{}", output.stderr);
    assert!(!output.stderr.contains("Warning"), "{}", output.stderr);
    assert_eq!(engine.scan_posts().len(), 1);
}

#[test]
fn a_checkout_git_cannot_read_stops_only_with_require_pushed() {
    let checkout = Checkout::pushed();
    checkout.write(".git/index", "not an index");
    let (engine, runner) = seeded(&checkout);

    let required = runner.run(&["scan", ".", "--require-pushed", "--yes", "--json"], "");
    let plain = runner.run(&["scan", ".", "--yes"], "");

    assert_eq!((required.code, plain.code), (1, 0), "{}{}{}", required.stdout, plain.stdout, plain.stderr);
    assert_eq!(json_of(&required)["error"]["code"], "pushed_check_failed");
    assert!(plain.stderr.contains("could not check"), "{}", plain.stderr);
    assert_eq!(engine.scan_posts().len(), 1);
}

#[test]
fn require_pushed_without_this_checkout_to_look_at_exits_2() {
    let checkout = Checkout::pushed();
    let (engine, runner) = seeded(&checkout);

    for args in [&["acme/widgets"][..], &["--zip", "app.zip", "--app", "billing"]] {
        let output = runner.run(&[&["scan"], args, &["--require-pushed", "--yes", "--json"]].concat(), "");

        assert_eq!(output.code, 2, "{args:?}: {}{}", output.stdout, output.stderr);
        assert_eq!(json_of(&output)["error"]["code"], "require_pushed_needs_checkout", "{args:?}");
    }
    assert!(engine.scan_posts().is_empty() && engine.access_requests().is_empty());
}

#[test]
fn a_checkout_with_everything_pushed_starts_with_no_word_about_it() {
    let on_branch: fn(&Checkout) = |_| {};
    let detached: fn(&Checkout) = |checkout| checkout.git(&["switch", "-q", "--detach"]);
    for change in [on_branch, detached] {
        let checkout = Checkout::pushed();
        change(&checkout);
        let (engine, runner) = seeded(&checkout);

        let output = runner.run(&["scan", "--require-pushed", "--yes"], "");

        assert_eq!(output.code, 0, "{}{}", output.stdout, output.stderr);
        assert_eq!(output.stderr, "");
        assert_eq!(engine.scan_posts().len(), 1);
    }
}
