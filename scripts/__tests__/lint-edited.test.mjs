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
      ["a redirect after a cd held in a variable", `D=${repo}/docs; cd "$D" && echo b > note.md`],
      ["a redirect after a subshell left the repo", `(cd ${outside} && ls); echo b > Cargo.toml`],
      ["a redirect after a cd that cannot be read", 'cd "$(pwd)" && echo b > Cargo.toml'],
      ["a heredoc into a tracked file", "cat > Cargo.toml <<'E'\nb\nE"],
      ["a redirect inside a shell heredoc", "bash <<'E'\necho b > Cargo.toml\nE"],
      ["a redirect after a heredoc ends", "cat <<E\nb\nE\necho b > Cargo.toml"],
      ["an inline script that writes", "python3 - <<'E'\nopen('Cargo.toml', 'w')\nE"],
    ],
    2,
  );

  each(
    [
      ["a new file of the same name outside", `cd ${outside} && echo b > Cargo.toml`],
      ["the same behind a variable", `S=${outside}; mkdir -p $S/a; cd $S/a; printf x > Cargo.toml`],
      ["heredoc text that names a tracked file", `cd ${outside} && cat > run.sh <<'E'\necho b > Cargo.toml\nE`],
      ["a new file in the repo", "echo b > new.txt"],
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
  ]) {
    it(`leaves ${JSON.stringify(command)} alone`, () => assert.equal(rewritten(command), null));
  }

  it("refuses a bare brace glob", () => assert.equal(bash("grep -r x --include=*.{ts,tsx} .").status, 2));
});

describe("an edit on main", () => {
  const edit = (file, session) => run("PostToolUse", "Edit", { file_path: path.join(repo, file) }, session);

  it("is mentioned once per session", () => {
    const first = edit("Cargo.toml", "once");
    assert.equal(first.status, 2);
    assert.match(first.stderr, /on `main`/);
    assert.equal(edit("docs/note.md", "once").status, 0);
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
