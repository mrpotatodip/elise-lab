#!/usr/bin/env node
// node tools/with-env.mjs src/<script>.ts [args]
// Runs a read-only database script with this package's .env, or, in a worktree that has
// none, with the one of the main checkout. Write scripts do not use it on purpose.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args) => spawnSync("git", args, { cwd: here, encoding: "utf8" }).stdout.trim();
const mainCheckout = path.dirname(git("rev-parse", "--path-format=absolute", "--git-common-dir"));
const inPackage = path.relative(git("rev-parse", "--show-toplevel"), here);

const env = [here, path.join(mainCheckout, inPackage)]
  .map((dir) => path.join(dir, ".env"))
  .find((file) => fs.existsSync(file));
if (!env) {
  console.error(`No .env in ${here} or in the main checkout.`);
  process.exit(1);
}

const [script, ...args] = process.argv.slice(2);

const schema = spawnSync("node", [path.join(here, "../../scripts/env-schema.mjs"), "check", "."], {
  cwd: here,
  stdio: "inherit",
});
if (schema.status !== 0) process.exit(1);

const result = spawnSync("tsx", [`--env-file=${env}`, script, ...args], {
  cwd: here,
  stdio: "inherit",
  env: { ...process.env, NODE_NO_WARNINGS: "1" },
});
process.exit(result.status ?? 1);
