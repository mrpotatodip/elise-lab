#!/usr/bin/env node
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { checkInputs } from "./check-inputs.mjs";

const project = process.argv[2];
const inputs = checkInputs(project);
if (!inputs) throw new Error(`Not a project folder: ${project}`);

const listed = spawnSync("git", ["ls-files", "--stage", "-z", "--", ...inputs], { maxBuffer: 64 * 1024 * 1024 });
if (listed.status !== 0 || listed.stdout.length === 0) throw new Error(`git ls-files failed: ${listed.stderr}`);

console.log(`key=${project}-${createHash("sha256").update(listed.stdout).digest("hex")}`);
