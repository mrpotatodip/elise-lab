use super::clone::git_step;
use serde::Serialize;
use std::path::Path;

pub(super) const CHANGED_LINES_FILE: &str = "changed-lines.json";
pub(super) const BASE_REF: &str = "refs/elise/base";

type Span = [u32; 2];

#[derive(Serialize, Debug, PartialEq)]
pub(super) struct Removed {
    from: u32,
    to: u32,
    after: u32,
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct FileChange {
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    old_path: Option<String>,
    added: Vec<Span>,
    changed: Vec<Span>,
    removed: Vec<Removed>,
}

fn start_and_count(range: &str) -> (u32, u32) {
    let mut parts = range.splitn(2, ',');
    let start = parts.next().and_then(|text| text.parse().ok()).unwrap_or(0);
    let count = parts.next().map_or(1, |text| text.parse().unwrap_or(0));
    (start, count)
}

fn without_prefix(path: &str) -> Option<String> {
    let path = path.split('\t').next().unwrap_or(path);
    (path != "/dev/null").then(|| path.get(2..).unwrap_or(path).to_string())
}

fn add_hunk(file: &mut FileChange, header: &str) {
    let mut ranges = header.split_whitespace().skip(1);
    let (Some(old), Some(new)) = (ranges.next(), ranges.next()) else {
        return;
    };
    let (from, old_count) = start_and_count(old.trim_start_matches('-'));
    let (start, new_count) = start_and_count(new.trim_start_matches('+'));
    if old_count == 0 {
        file.added.push([start, start + new_count.saturating_sub(1)]);
    } else if new_count == 0 {
        file.removed.push(Removed { from, to: from + old_count - 1, after: start });
    } else {
        file.changed.push([start, start + new_count - 1]);
    }
}

pub(super) fn parse(diff: &str) -> Vec<FileChange> {
    let mut files = Vec::new();
    let mut current = FileChange::default();
    let mut old_path: Option<String> = None;
    let mut in_hunk = false;
    let finish = |current: &mut FileChange, files: &mut Vec<FileChange>| {
        let done = std::mem::take(current);
        if !done.added.is_empty() || !done.changed.is_empty() || !done.removed.is_empty() {
            files.push(done);
        }
    };
    for line in diff.lines() {
        if line.starts_with("diff --git ") {
            finish(&mut current, &mut files);
            old_path = None;
            in_hunk = false;
        } else if line.starts_with("@@ ") {
            in_hunk = true;
            add_hunk(&mut current, line);
        } else if in_hunk {
            continue;
        } else if let Some(path) = line.strip_prefix("--- ") {
            old_path = without_prefix(path);
        } else if let Some(path) = line.strip_prefix("+++ ") {
            match without_prefix(path) {
                Some(path) => {
                    current.old_path = old_path.clone().filter(|old| *old != path);
                    current.path = path;
                }
                None => current.path = old_path.clone().unwrap_or_default(),
            }
        }
    }
    finish(&mut current, &mut files);
    files
}

pub(super) async fn read(repo: &Path, base: &str) -> Result<String, String> {
    let range = format!("{base}...HEAD");
    let args =
        ["-c", "core.quotepath=off", "diff", "-U0", "-M", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", &range];
    let diff = git_step(repo, &args, None).await?;
    let base_sha = String::from_utf8_lossy(&git_step(repo, &["rev-parse", base], None).await?).trim().to_string();
    let head_sha = String::from_utf8_lossy(&git_step(repo, &["rev-parse", "HEAD"], None).await?).trim().to_string();
    let files = parse(&String::from_utf8_lossy(&diff));
    serde_json::to_string(&serde_json::json!({ "base": base_sha, "head": head_sha, "files": files }))
        .map_err(|e| format!("Could not write the changed lines: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const DIFF: &str = "diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -3,0 +4,2 @@ context
+one
+two
@@ -10 +12 @@
-old
+new
@@ -20,3 +21,0 @@
-gone
-gone
-gone
@@ -30,2 +28,3 @@
-a
-b
+a2
+b2
+c2
diff --git a/src/old.ts b/src/moved.ts
similarity index 90%
rename from src/old.ts
rename to src/moved.ts
index 3..4 100644
--- a/src/old.ts
+++ b/src/moved.ts
@@ -1 +1 @@
-x
+y
diff --git a/src/same.ts b/src/renamed.ts
similarity index 100%
rename from src/same.ts
rename to src/renamed.ts
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,3 @@
+a
+b
+c
diff --git a/src/dead.ts b/src/dead.ts
deleted file mode 100644
--- a/src/dead.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-a
-b
";

    fn spans(found: &FileChange) -> serde_json::Value {
        let removed: Vec<[u32; 3]> = found.removed.iter().map(|r| [r.from, r.to, r.after]).collect();
        serde_json::json!({ "added": found.added, "changed": found.changed, "removed": removed })
    }

    fn expected(added: &[Span], changed: &[Span], removed: &[[u32; 3]]) -> serde_json::Value {
        serde_json::json!({ "added": added, "changed": changed, "removed": removed })
    }

    #[test]
    fn a_diff_becomes_positions_for_added_changed_and_removed_lines() {
        let files = parse(DIFF);

        let paths: Vec<&str> = files.iter().map(|file| file.path.as_str()).collect();
        assert_eq!(paths, ["src/a.ts", "src/moved.ts", "src/new.ts", "src/dead.ts"]);
        assert_eq!(spans(&files[0]), expected(&[[4, 5]], &[[12, 12], [28, 30]], &[[20, 22, 21]]));
        assert_eq!(files[1].old_path.as_deref(), Some("src/old.ts"));
        assert_eq!(spans(&files[1]), expected(&[], &[[1, 1]], &[]));
        assert_eq!(spans(&files[2]), expected(&[[1, 3]], &[], &[]));
        assert_eq!(spans(&files[3]), expected(&[], &[], &[[1, 2, 0]]));
    }

    #[test]
    fn a_pure_rename_reports_nothing() {
        let rename = "diff --git a/a.ts b/b.ts\nsimilarity index 100%\nrename from a.ts\nrename to b.ts\n";

        assert_eq!(parse(rename), []);
    }

    fn git(repo: &Path, args: &[&str]) {
        let done = std::process::Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(repo)
            .output()
            .unwrap();
        assert!(done.status.success(), "{args:?}: {}", String::from_utf8_lossy(&done.stderr));
    }

    #[tokio::test]
    async fn a_real_pull_request_reports_its_own_lines_against_the_merge_base_and_a_move_reports_none() {
        let repo = std::env::temp_dir().join(format!("elise-changed-lines-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&repo).unwrap();
        let text = |lines: &[&str]| lines.iter().map(|line| format!("{line}\n")).collect::<String>();
        let write = |name: &str, body: String| std::fs::write(repo.join(name), body).unwrap();
        git(&repo, &["init", "-q", "-b", "main"]);
        write("guard.ts", text(&["a", "b", "if (!owner) deny();", "d", "e", "f", "g"]));
        write("moved-from.ts", text(&["one", "two", "three", "four", "five", "six"]));
        git(&repo, &["add", "."]);
        git(&repo, &["commit", "-q", "-m", "base"]);
        git(&repo, &["checkout", "-q", "-b", "pr"]);
        write("guard.ts", text(&["a", "b", "d", "e", "f", "g", "h"]));
        git(&repo, &["mv", "moved-from.ts", "moved-to.ts"]);
        git(&repo, &["commit", "-q", "-a", "-m", "pr"]);
        git(&repo, &["checkout", "-q", "main"]);
        write("later.ts", "main moved on\n".to_string());
        git(&repo, &["add", "."]);
        git(&repo, &["commit", "-q", "-m", "main moves on"]);
        git(&repo, &["checkout", "-q", "pr"]);

        let json: serde_json::Value = serde_json::from_str(&read(&repo, "main").await.unwrap()).unwrap();

        let _ = std::fs::remove_dir_all(&repo);
        let files = json["files"].as_array().unwrap();
        assert_eq!(files.len(), 1, "{json}");
        assert_eq!(files[0]["path"], "guard.ts");
        assert_eq!(files[0]["removed"], serde_json::json!([{ "from": 3, "to": 3, "after": 2 }]));
        assert_eq!(files[0]["added"], serde_json::json!([[7, 7]]));
    }

    #[test]
    fn the_json_holds_positions_and_no_code() {
        let json = serde_json::to_string(&parse(DIFF)).unwrap();

        assert!(json.contains("\"oldPath\":\"src/old.ts\""), "{json}");
        for code in ["one", "two", "gone", "new\"", "a2"] {
            assert!(!json.contains(code), "{code} in {json}");
        }
    }
}
