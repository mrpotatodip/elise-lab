#!/usr/bin/env node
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

const replace = (source, destination, prepare = () => {}) => {
  const incoming = `${destination}.incoming`;
  fs.copyFileSync(source, incoming);
  fs.chmodSync(incoming, 0o755);
  prepare(incoming);
  fs.renameSync(incoming, destination);
};

fs.mkdirSync(folder, { recursive: true });
if (fs.existsSync(installed)) replace(installed, `${installed}.previous`);
replace(path.join(target, "release/elise"), installed, (incoming) => {
  if (process.platform === "darwin") run("codesign", ["--force", "--sign", "-", incoming]);
});

console.log(`${run(installed, ["--version"])} installed at ${installed}`);
