#!/usr/bin/env node
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { folders } from "./check-projects.mjs";
import { readManifests, workspaceDependencies } from "./check-reads.mjs";

const SHARED_INPUTS = [
  "pnpm-lock.yaml",
  "package.json",
  "pnpm-workspace.yaml",
  ".npmrc",
  ".nvmrc",
  ".oxfmtrc.json",
  "patches",
  ":(glob)scripts/check-*.mjs",
  ".github/workflows/check.yml",
];

const project = process.argv[2];
const manifests = readManifests([...folders("apps"), ...folders("packages")]);
const own = manifests.find(({ dir }) => dir === project);
if (!own) throw new Error(`Not a project folder: ${project}`);

const dependencies = workspaceDependencies(own, manifests);
const covered = manifests.filter(({ dir }) => dir === project || dependencies.has(dir));
const inputs = [...SHARED_INPUTS, ...covered.flatMap(({ dir, reads }) => [dir, ...reads])];

const listed = spawnSync("git", ["ls-files", "--stage", "-z", "--", ...inputs], { maxBuffer: 64 * 1024 * 1024 });
if (listed.status !== 0 || listed.stdout.length === 0) throw new Error(`git ls-files failed: ${listed.stderr}`);

console.log(`key=${project}-${createHash("sha256").update(listed.stdout).digest("hex")}`);
