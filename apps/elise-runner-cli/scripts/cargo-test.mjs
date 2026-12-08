#!/usr/bin/env node
// Runs the core and cli tests. With cargo-nextest installed every test
// binary runs at once (about twice as fast); without it, plain cargo test.
import { spawnSync } from "node:child_process";

const crates = ["-p", "elise-runner-core", "-p", "elise-runner-cli"];
const hasNextest = spawnSync("cargo", ["nextest", "--version"], { stdio: "ignore" }).status === 0;
const args = hasNextest
  ? ["nextest", "run", "--no-fail-fast", "--status-level", "fail", "--final-status-level", "fail", ...crates]
  : ["test", "--quiet", "--no-fail-fast", ...crates];
const run = spawnSync("cargo", args, { stdio: "inherit" });
process.exit(run.status ?? 1);
