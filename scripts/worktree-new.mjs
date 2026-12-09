#!/usr/bin/env node
// pnpm worktree:new <branch> [base]
// Makes .claude/worktrees/<last part of the branch> on a new branch from base
// (default origin/main), ready to commit in: the branch name passes the hook,
// no upstream (a push never lands on the base), node_modules installed from the
// store, and the main checkout's .dev.vars and .env files linked.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const [branch, base = "origin/main"] = process.argv.slice(2);
if (!branch) {
  console.error("usage: pnpm worktree:new <branch> [base]");
  process.exit(2);
}

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.status !== 0) {
    console.error(`worktree:new: ${command} ${args.join(" ")} failed`);
    process.exit(result.status ?? 1);
  }
};
const git = (args) => spawnSync("git", args, { encoding: "utf8" }).stdout.trim();

const main = path.dirname(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
const folder = path.join(main, ".claude", "worktrees", branch.split("/").pop());
if (fs.existsSync(folder)) {
  console.error(`worktree:new: ${path.relative(main, folder)} already exists`);
  process.exit(2);
}

run("node", [path.join(main, "scripts", "lint-branch-name.mjs")], { env: { ...process.env, BRANCH: branch } });
if (base.startsWith("origin/")) run("git", ["-C", main, "fetch", "-q", "origin"]);
run("git", ["-C", main, "worktree", "add", "-q", "-b", branch, folder, base]);
spawnSync("git", ["-C", folder, "branch", "--unset-upstream"], { stdio: "ignore" });
run("pnpm", ["install", "--offline", "--frozen-lockfile", "--silent"], { cwd: folder });
run("node", [path.join(folder, "scripts", "worktree-env.mjs")], { cwd: folder });
console.log(`${folder}  ${branch} from ${base}`);
