#!/usr/bin/env node
// Builds this checkout's `elise` and installs it where install.sh puts the released one
// (`ELISE_RUNNER_INSTALL_DIR`, default ~/.local/bin). The binary that was there is kept as
// `elise.previous`. The new one is copied beside it and renamed into place: macOS kills a
// signed binary that is overwritten in place.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const fail = (message) => {
  console.error(`install-local: ${message}`);
  process.exit(1);
};

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", ...options });
  if (result.status !== 0) fail(`\`${command} ${args.join(" ")}\` failed. ${result.stderr ?? ""}`.trim());
  return (result.stdout ?? "").trim();
};

if (process.platform === "win32") fail("macOS and Linux only.");

const commit = run("git", ["rev-parse", "--short", "HEAD"]);
const dirty = run("git", ["status", "--porcelain", "--", ".", "../elise-engine-api/skills"]) ? "+edits" : "";
run("cargo", ["build", "--release", "-p", "elise-runner-cli"], {
  stdio: "inherit",
  env: { ...process.env, ELISE_BUILD: `${commit}${dirty}` },
});

const target = JSON.parse(
  run("cargo", ["metadata", "--no-deps", "--format-version", "1"], { maxBuffer: 1 << 26 }),
).target_directory;
const folder = process.env.ELISE_RUNNER_INSTALL_DIR || path.join(os.homedir(), ".local/bin");
const installed = path.join(folder, "elise");
const incoming = `${installed}.incoming`;

fs.mkdirSync(folder, { recursive: true });
fs.copyFileSync(path.join(target, "release/elise"), incoming);
fs.chmodSync(incoming, 0o755);
if (fs.existsSync(installed)) fs.copyFileSync(installed, `${installed}.previous`);
fs.renameSync(incoming, installed);

console.log(`${run(installed, ["--version"])} installed at ${installed}`);
