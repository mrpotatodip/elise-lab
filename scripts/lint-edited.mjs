#!/usr/bin/env node
// Claude Code hook. Lints the .ts/.tsx files the tool just wrote:
// the edited file for Edit and Write, and for Bash the files the command changed.
// PreToolUse records the mtime of every changed file before a Bash command runs;
// PostToolUse lints only the files whose mtime moved since, so a file the user
// edits at the same time is never blamed on the agent. With no record (the
// PreToolUse hook is missing) it falls back to files modified in the last few
// seconds. Exit 2 sends stderr to the agent.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { findFileRatchetBreak } from "./check-ratchets.mjs";

const RECENT_MS = 15_000;
const MAX_LINES = 30;
const input = JSON.parse(fs.readFileSync(0, "utf8"));
const root = input.cwd ?? process.cwd();
const snapshotPath = path.join(os.tmpdir(), `lint-edited-${input.tool_use_id ?? input.session_id ?? "session"}.json`);

const dirty = () => {
  const git = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8" }).stdout.split("\n").filter(Boolean);
  const top = git(["rev-parse", "--show-toplevel"])[0] ?? root;
  const names = new Set([...git(["diff", "--name-only", "HEAD"]), ...git(["ls-files", "-o", "--exclude-standard"])]);
  return new Map(
    [...names]
      .map((name) => path.join(top, name))
      .filter((file) => fs.existsSync(file))
      .map((file) => [file, fs.statSync(file).mtimeMs]),
  );
};

// A command split into runs of shell code and heredoc bodies. A body is data unless the line
// that opens it starts a shell; a `<<WORD` with no closing line is not read as a heredoc.
const segments = (command) => {
  const lines = command.split("\n");
  const parts = [];
  for (let i = 0; i < lines.length; i++) {
    parts.push({ text: lines[i], data: false });
    const opened = [...lines[i].matchAll(/(?<!<)<<(?!<)(-?)\s*(['"]?)([A-Za-z_]\w*)\2/g)];
    const shell = /\b(?:bash|sh|zsh|eval|ssh)\b/.test(lines[i]);
    for (const [, dash, , word] of opened) {
      const end = lines.findIndex((line, at) => at > i && (dash ? line.replace(/^\t+/, "") : line) === word);
      if (end === -1) continue;
      while (++i <= end) parts.push({ text: lines[i], data: !shell && i < end });
      i = end;
    }
  }
  return parts;
};

const shellCode = (command) =>
  segments(command)
    .filter((part) => !part.data)
    .map((part) => part.text)
    .join("\n");

// `$NAME` filled in from the command's own literal assignments, then from the environment.
const expander = (code) => {
  const assigned = new Map(
    [...code.matchAll(/(?:^|[;&\n])\s*([A-Za-z_]\w*)=(['"]?)([^\s;&|'"$`()]+)\2(?=\s|;|&|$)/g)].map((match) => [
      match[1],
      match[3],
    ]),
  );
  return (word) =>
    word
      .replace(/\$\{?([A-Za-z_]\w*)\}?/g, (whole, name) => assigned.get(name) ?? process.env[name] ?? whole)
      .replace(/^~(?=\/|$)/, os.homedir());
};

// The directories a bare file name at `end` may mean: the hook's cwd and each `cd` before it.
// After a `cd` to a known absolute folder, outside any subshell, only the folder reached counts.
const workDirs = (code, expand, end = code.length) => {
  const before = code.slice(0, end);
  const dirs = [root];
  let known = false;
  for (const match of before.matchAll(/\bcd\s+(['"]?)([^\s;&|'"]+)\1/g)) {
    const target = expand(match[2]);
    if (/[$`]|^-$/.test(target)) {
      known = false;
      continue;
    }
    known ||= path.isAbsolute(target);
    dirs.push(path.resolve(dirs.at(-1), target));
  }
  return known && !/\(\s*cd\b/.test(before) ? [dirs.at(-1)] : dirs;
};

const isTracked = (target, dirs) =>
  dirs.some(
    (dir) =>
      fs.existsSync(dir) &&
      spawnSync("git", ["ls-files", "--error-unmatch", "--", target], { cwd: dir, stdio: "ignore" }).status === 0,
  );

// A script that rewrites a tracked file skips the Edit tool's stale-read check, so a change
// the user or another session made meanwhile is lost. New and untracked files are fine.
// `-i` may carry a backup suffix (`-i.bak`, `-i''`), so anything may follow it.
const rewritesTrackedFile = (command) => {
  const code = shellCode(command);
  const expand = expander(code);
  const unquoted = (word) => expand(word.replace(/^['"]|['"]$/g, ""));
  const inPlace = /\b(?:sed|perl)\b[^|;&\n]*\s(?:-[A-Za-z]*i\S*|--in-place)(?:\s|=|$)/.test(code);
  const redirected = [...code.matchAll(/(?:>>?|\btee\s+(?:-a\s+)?)\s*([^\s|;&<>]+)/g)];
  const words = code.split(/\s+/).map(unquoted);
  const dirs = workDirs(code, expand);
  // An inline script (`python3 - <<EOF`, `node -e`) that opens a file for writing does the same.
  const scripted =
    /\b(?:python3?|node|ruby|perl|deno|bun)\b/.test(command) &&
    /open\([^)]*['"][wa]\+?['"]|writeFileSync|writeFile\(|write_text|File\.write/.test(command);
  const named = scripted ? (command.match(/[\w@./~-]+\.[A-Za-z]{1,5}\b/g) ?? []) : [];
  return (
    (inPlace && words.some((word) => isTracked(word, dirs))) ||
    redirected.some((match) => isTracked(unquoted(match[1]), workDirs(code, expand, match.index))) ||
    named.some((target) => isTracked(target, dirs))
  );
};

// zsh stops on an unmatched glob such as `--include=*.tsx`, so the shell must not see the `*`.
// This quotes each one that sits outside quotes. A brace glob is left as it is: quoted, grep
// would take the braces literally and match nothing.
const quoteIncludeGlobs = (command) => {
  let quote = "";
  const quoteLine = (line) => {
    let out = "";
    for (let i = 0; i < line.length; i++) {
      const glob = !quote && /^(--(?:include|exclude)=)(\*[^\s;|&<>()'"\\]*)/.exec(line.slice(i));
      if (glob && !glob[2].includes("{")) {
        out += `${glob[1]}'${glob[2]}'`;
        i += glob[0].length - 1;
        continue;
      }
      if (line[i] === "\\" && quote !== "'") {
        out += line.slice(i, i + 2);
        i++;
        continue;
      }
      if (line[i] === quote) quote = "";
      else if (!quote && (line[i] === "'" || line[i] === '"')) quote = line[i];
      else if (!quote && line[i] === "#" && /(^|\s)$/.test(out)) return out + line.slice(i);
      out += line[i];
    }
    return out;
  };
  return segments(command)
    .map((part) => (part.data ? part.text : quoteLine(part.text)))
    .join("\n");
};
const bareBraceGlob = (command) => /(?:^|\s)--(?:include|exclude)=\*[^\s'"]*\{/.test(shellCode(command));

if (input.hook_event_name === "PreToolUse") {
  if (input.tool_name !== "Bash") process.exit(0);
  const command = input.tool_input?.command ?? "";
  if (rewritesTrackedFile(command)) {
    console.error(
      "This command rewrites a tracked file. Use the Edit tool on existing files (sed -i, perl -i, >, >>, tee and an inline python or node script skip its stale-read check). New files may be written any way.",
    );
    process.exit(2);
  }
  if (bareBraceGlob(command)) {
    console.error(
      "Quote the glob, one --include per extension: --include='*.ts' --include='*.tsx'. `rg -n pattern --glob '*.{ts,tsx}'` avoids the problem.",
    );
    process.exit(2);
  }
  fs.writeFileSync(snapshotPath, JSON.stringify(Object.fromEntries(dirty())));
  const quoted = quoteIncludeGlobs(command);
  if (quoted !== command) {
    console.log(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { ...input.tool_input, command: quoted } },
      }),
    );
  }
  process.exit(0);
}

const readSnapshot = () => {
  try {
    const before = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
    fs.rmSync(snapshotPath, { force: true });
    return before;
  } catch {
    return null;
  }
};

const changed = () => {
  const before = readSnapshot();
  return [...dirty()]
    .filter(([file, mtime]) => (before ? before[file] !== mtime : Date.now() - mtime < RECENT_MS))
    .map(([file]) => file);
};

const files = input.tool_name === "Bash" ? changed() : [input.tool_input?.file_path].filter(Boolean);

const byApp = new Map();
for (const file of files) {
  if (!/\.(ts|tsx)$/.test(file)) continue;
  const app = file.match(/^(.*\/apps\/[^/]+)\/src\//)?.[1];
  if (!app || !fs.existsSync(path.join(app, "oxlint.config.ts"))) continue;
  byApp.set(app, [...(byApp.get(app) ?? []), path.relative(app, file)]);
}

// A change made of several edits leaves an unused import or variable after the first one,
// or a JSX tag whose import comes in the next edit.
// That is not worth an interruption: `pnpm check:apps` still catches it at the end.
const HALF_DONE = /\b(?:no-unused-vars|jsx-no-undef|no-undef)\b/;

const report = [];
for (const [app, list] of byApp) {
  const run = spawnSync("pnpm", ["exec", "oxlint", "--no-error-on-unmatched-pattern", ...list], {
    cwd: app,
    encoding: "utf8",
  });
  if (run.status === 0) continue;
  const lines = (run.stdout + run.stderr)
    .trim()
    .split("\n")
    .filter((line) => !HALF_DONE.test(line));
  if (lines.some((line) => /: error /.test(line))) report.push(lines.join("\n"));
}
for (const file of files) {
  const checkout = file.match(/^(.*)\/apps\/[^/]+\//)?.[1];
  if (!checkout || !fs.existsSync(file)) continue;
  const broken = findFileRatchetBreak(checkout, path.relative(checkout, file));
  if (broken) report.push(broken);
}

// The first edit of a session to a tracked file on `main` gets one reminder per checkout.
const mainBranchNotice = (file) => {
  if (!fs.existsSync(file)) return null;
  const git = (...args) => spawnSync("git", args, { cwd: path.dirname(file), encoding: "utf8" });
  if (git("ls-files", "--error-unmatch", "--", path.basename(file)).status !== 0) return null;
  if (git("branch", "--show-current").stdout.trim() !== "main") return null;
  const top = git("rev-parse", "--show-toplevel").stdout.trim();
  const marker = path.join(os.tmpdir(), `lint-edited-main-${input.session_id}-${top.replace(/\W+/g, "-")}`);
  if (fs.existsSync(marker)) return null;
  fs.writeFileSync(marker, "");
  return `You edited a tracked file on \`main\` in ${top}. If this change is headed for a PR, move it to a worktree under .claude/worktrees/. Otherwise carry on; this is said once.`;
};

const notice = input.tool_name === "Bash" ? null : files.map(mainBranchNotice).find(Boolean);

if (report.length) {
  const pending =
    input.tool_name === "Bash"
      ? ""
      : "\n(If more edits of this change are still to come, an error above may clear after them.)";
  console.error(report.join("\n").split("\n").slice(0, MAX_LINES).join("\n") + pending);
}
if (notice) console.error(notice);
if (report.length || notice) process.exit(2);
