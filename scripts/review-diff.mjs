#!/usr/bin/env node
// node scripts/review-diff.mjs <base> [out-dir]
// Writes the diff of <base>...HEAD as one file per project (apps/x, packages/x,
// or "root" for the rest) and prints one line per diff file: its path, its line
// count and how many changed files it holds. A reviewer reads each one with Read
// and an offset, so no part of the diff is lost to a cut-off command output.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const [base, outArg] = process.argv.slice(2);
if (!base || base.startsWith("--")) {
  console.error("usage: node scripts/review-diff.mjs <base> [out-dir]");
  process.exit(2);
}

const git = (args) => {
  const run = spawnSync("git", args, { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  if (run.status !== 0) {
    console.error(run.stderr.trim());
    process.exit(1);
  }
  return run.stdout;
};

// Generated files: listed by name, left out of the diff files.
const GENERATED = [/\/migrations\/meta\//, /(^|\/)(Cargo\.lock|pnpm-lock\.yaml)$/, /routeTree\.gen\.ts$/];

const range = `${base}...HEAD`;
const changed = git(["diff", "--name-only", range]).split("\n").filter(Boolean);
const generated = changed.filter((file) => GENERATED.some((pattern) => pattern.test(file)));
const files = changed.filter((file) => !generated.includes(file));
if (files.length === 0) {
  console.error(`no changes in ${range}`);
  process.exit(1);
}

const projectOf = (file) => {
  const [top, name] = file.split("/");
  return (top === "apps" || top === "packages") && name && file.split("/").length > 2 ? `${top}/${name}` : "root";
};
const byProject = Map.groupBy(files, projectOf);

const out = outArg ?? fs.mkdtempSync(path.join(os.tmpdir(), "review-diff-"));
fs.mkdirSync(out, { recursive: true });
console.log(`${files.length} files changed in ${range}, one diff file per project:`);
for (const [project, projectFiles] of byProject) {
  const diff = git(["diff", range, "--", ...projectFiles]);
  const file = path.join(out, `${project.replaceAll("/", "__")}.diff`);
  fs.writeFileSync(file, diff);
  console.log(`${file}: ${diff.split("\n").length} lines, ${projectFiles.length} files`);
}
if (generated.length > 0) console.log(`generated, not in the diff files: ${generated.join(", ")}`);
