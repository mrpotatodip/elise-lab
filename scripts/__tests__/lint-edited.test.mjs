import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const hook = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../lint-edited.mjs");
const temp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const repo = temp("lint-edited-repo-");
const outside = temp("lint-edited-outside-");
const git = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });

git("init", "-q", "-b", "main");
fs.writeFileSync(path.join(repo, "Cargo.toml"), "a\n");
fs.mkdirSync(path.join(repo, "docs"));
fs.writeFileSync(path.join(repo, "docs/note.md"), "a\n");
git("add", "-A");
git("commit", "-q", "-m", "first");

after(() => {
  for (const dir of [repo, outside]) fs.rmSync(dir, { recursive: true, force: true });
});

const run = (event, tool, toolInput, session = "s") => {
  const result = spawnSync("node", [hook], {
    cwd: repo,
    encoding: "utf8",
    input: JSON.stringify({
      hook_event_name: event,
      tool_name: tool,
      tool_input: toolInput,
      cwd: repo,
      session_id: `${session}-${process.pid}`,
    }),
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};
const bash = (command) => run("PreToolUse", "Bash", { command, description: "d" });

describe("rewrites of a tracked file", () => {
  const each = (cases, status) => {
    for (const [name, command] of cases)
      it(`${status ? "refuses" : "allows"} ${name}`, () => assert.equal(bash(command).status, status));
  };

  each(
    [
      ["a redirect", "echo b > Cargo.toml"],
      ["an in-place edit", "sed -i '' s/a/b/ Cargo.toml"],
      ["a redirect after a relative cd", "cd docs && echo b >> note.md"],
      ["a redirect after an absolute cd into the repo", `cd ${repo}/docs && echo b > note.md`],
      ["a redirect after a subshell left the repo", `(cd ${outside} && ls); echo b > Cargo.toml`],
      ["a redirect after a later cd in a subshell", `(true; cd ${outside}); echo b > Cargo.toml`],
      ["a redirect after a cd that cannot be read", 'cd "$(pwd)" && echo b > Cargo.toml'],
      ["a redirect after a cd to a missing folder", `cd ${outside}/none; echo b > Cargo.toml`],
      ["a redirect after a quoted cd", `echo "cd ${outside}"; echo b > Cargo.toml`],
      ["a redirect after a piped cd", `cd ${outside} | true; echo b > Cargo.toml`],
      ["an in-place edit before a cd", `sed -i '' s/a/b/ Cargo.toml && cd ${outside}`],
      ["a second cd back into the repo", `cd ${outside} && cd ${repo} && echo b > Cargo.toml`],
      ["a heredoc into a tracked file", "cat > Cargo.toml <<'E'\nb\nE"],
      ["a redirect inside a shell heredoc", "bash <<'E'\necho b > Cargo.toml\nE"],
      ["a redirect inside a sourced heredoc", "source /dev/stdin <<'E'\necho b > Cargo.toml\nE"],
      ["a heredoc piped to a shell", "cat <<'E' | bash\necho b > Cargo.toml\nE"],
      ["a substitution inside an unquoted heredoc", "cat <<E\n$(echo b > Cargo.toml)\nE"],
      ["a redirect below a comment that looks like a heredoc", "# see <<E\necho b > Cargo.toml\nE"],
      ["a redirect after a heredoc ends", "cat <<'E'\nb\nE\necho b > Cargo.toml"],
      ["an inline script that writes", "python3 - <<'E'\nopen('Cargo.toml', 'w')\nE"],
    ],
    2,
  );

  each(
    [
      ["a new file of the same name outside", `cd ${outside} && echo b > Cargo.toml`],
      ["heredoc text that names a tracked file", `cd ${outside} && cat > run.sh <<'E'\necho b > Cargo.toml\nE`],
      ["the same written by full path", `cat > ${outside}/run.sh <<'E'\necho b > Cargo.toml\nE`],
      ["a new file in the repo", "echo b > new.txt"],
      [
        "a new script whose text writes a tracked file",
        "cat > new.mjs <<'E'\nfs.writeFileSync('Cargo.toml', '')\nE\nnode --version",
      ],
    ],
    0,
  );
});

describe("include globs", () => {
  const rewritten = (command) => {
    const result = bash(command);
    assert.equal(result.status, 0);
    return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput.updatedInput : null;
  };

  it("quotes a bare glob and keeps the other input fields", () => {
    assert.deepEqual(rewritten("grep -rn x --include=*.ts --exclude=*.test.ts . | head"), {
      command: "grep -rn x --include='*.ts' --exclude='*.test.ts' . | head",
      description: "d",
    });
  });

  for (const command of [
    "grep -rn x --include='*.ts' .",
    'echo "use --include=*.ts"',
    "cat <<'E'\n--include=*.ts\nE",
    "python3 <<E\n--include=*.ts\nE",
    "grep -r x --include=*.$EXT .",
    'case "$1" in --include=*) ;; esac',
    'echo "${1#--include=*}"',
  ]) {
    it(`leaves ${JSON.stringify(command)} alone`, () => assert.equal(rewritten(command), null));
  }

  it("refuses a bare brace glob", () => assert.equal(bash("grep -r x --include=*.{ts,tsx} .").status, 2));
});

describe("git stash", () => {
  for (const command of [
    "git stash",
    "git stash push -u",
    "git stash pop",
    "git stash -u",
    "git add . && git stash save",
  ]) {
    it(`refuses ${JSON.stringify(command)}`, () => assert.equal(bash(command).status, 2));
  }
  for (const command of [
    "git stash push -u -m retro-tag",
    "git stash push --message=retro-tag",
    "git stash list --format='%H %gs'",
    "git stash apply abc123",
    "git stash drop stash@{0}",
  ]) {
    it(`allows ${JSON.stringify(command)}`, () => assert.equal(bash(command).status, 0));
  }
});

describe("an edit on main", () => {
  const edit = (file, session) => run("PostToolUse", "Edit", { file_path: path.join(repo, file) }, session);

  it("is mentioned once per session", () => {
    const first = edit("Cargo.toml", "once");
    assert.equal(first.status, 2);
    assert.match(first.stderr, /on `main`/);
    assert.equal(edit("docs/note.md", "once").status, 0);
  });

  it("is refused once before the edit, then allowed", () => {
    const before = (file) => run("PreToolUse", "Edit", { file_path: path.join(repo, file) }, "before");
    const first = before("Cargo.toml");
    assert.equal(first.status, 2);
    assert.match(first.stderr, /pnpm worktree:new/);
    assert.equal(before("Cargo.toml").status, 0);
    assert.equal(edit("Cargo.toml", "before").status, 0);
  });

  it("is not mentioned for an untracked file", () => {
    fs.writeFileSync(path.join(repo, "scratch.md"), "a\n");
    assert.equal(edit("scratch.md", "untracked").status, 0);
  });

  it("is not mentioned on another branch", () => {
    git("switch", "-q", "-c", "other");
    assert.equal(edit("Cargo.toml", "branch").status, 0);
    git("switch", "-q", "main");
  });
});
