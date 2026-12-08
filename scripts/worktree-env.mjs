#!/usr/bin/env node
// node scripts/worktree-env.mjs
// Run inside a worktree. Links each `.dev.vars` and `.env` under apps/* and
// packages/* of the main checkout into the same place in this worktree, so the
// dev servers and db scripts start here. Prints file names only, never values.
// A file the worktree already has is left alone.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const git = (args) => spawnSync("git", args, { encoding: "utf8" }).stdout.trim();
const here = git(["rev-parse", "--show-toplevel"]);
const main = path.dirname(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
if (!here || here === main) {
  console.error("run this inside a worktree, not the main checkout");
  process.exit(2);
}

const ENV_FILES = [".dev.vars", ".env"];
const dirs = ["apps", "packages"].flatMap((top) =>
  fs.existsSync(path.join(main, top))
    ? fs
        .readdirSync(path.join(main, top), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(top, entry.name))
    : [],
);

let linked = 0;
for (const dir of dirs) {
  for (const name of ENV_FILES) {
    const source = path.join(main, dir, name);
    const target = path.join(here, dir, name);
    if (!fs.existsSync(source) || !fs.existsSync(path.dirname(target))) continue;
    if (fs.existsSync(target)) {
      console.log(`${dir}/${name}: already here`);
      continue;
    }
    fs.symlinkSync(source, target);
    linked += 1;
    console.log(`${dir}/${name}: linked`);
  }
}
console.log(`${linked} linked from ${main}`);
