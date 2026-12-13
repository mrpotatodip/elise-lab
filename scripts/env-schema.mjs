#!/usr/bin/env node
// node scripts/env-schema.mjs check <projectDir>
// Checks a project's local env values against its `.env.schema` (varlock). Silent on success.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { jsonc } from "./check-rules.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" }).stdout.trim();

export const schemaItems = (projectDir) => {
  const items = [];
  let comments = [];
  for (const line of fs.readFileSync(path.join(projectDir, ".env.schema"), "utf8").split("\n")) {
    if (line.startsWith("#")) {
      comments.push(line);
      continue;
    }
    const key = /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1];
    if (key) {
      const text = comments.join("\n");
      items.push({ key, optional: /@optional\b/.test(text), sensitive: /@sensitive\b/.test(text) });
    }
    comments = [];
  }
  return items;
};

// A file of this checkout, or failing that the same path in the main checkout (a worktree has none of its own).
const findFile = (projectDir, name) => {
  const here = path.resolve(projectDir);
  const top = git(here, "rev-parse", "--show-toplevel");
  const common = git(here, "rev-parse", "--path-format=absolute", "--git-common-dir");
  const candidates = [path.join(here, name)];
  if (top && common) candidates.push(path.join(path.dirname(common), path.relative(top, here), name));
  return candidates.find((file) => fs.existsSync(file));
};

const readEnvFile = (projectDir, name) => {
  const file = findFile(projectDir, name);
  return file ? parseEnv(fs.readFileSync(file, "utf8")) : {};
};

export const localValues = (projectDir) => {
  const wrangler = path.join(projectDir, "wrangler.jsonc");
  if (!fs.existsSync(wrangler)) return readEnvFile(projectDir, ".env");
  const vars = jsonc(fs.readFileSync(wrangler, "utf8")).vars ?? {};
  const strings = Object.fromEntries(Object.entries(vars).filter(([, value]) => typeof value === "string"));
  return { ...strings, ...readEnvFile(projectDir, ".dev.vars") };
};

export const checkValues = (projectDir, values) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "env-schema-"));
  try {
    fs.copyFileSync(path.join(projectDir, ".env.schema"), path.join(tmp, ".env.schema"));
    const result = spawnSync(path.join(repoRoot, "node_modules/.bin/varlock"), ["load", "--path", `${tmp}/`], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, ...values },
    });
    return {
      ok: result.status === 0,
      output: `${result.error?.message ?? ""}${result.stdout ?? ""}${result.stderr ?? ""}`,
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};

const valuesWithOverrides = (projectDir) => {
  const values = localValues(projectDir);
  for (const { key } of schemaItems(projectDir)) if (key in process.env) values[key] = process.env[key];
  return values;
};

const scanStaged = (projectDir, values) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "env-scan-"));
  try {
    fs.copyFileSync(path.join(projectDir, ".env.schema"), path.join(tmp, ".env.schema"));
    const result = spawnSync(
      path.join(repoRoot, "node_modules/.bin/varlock"),
      ["scan", "--staged", "--path", `${tmp}/`],
      { cwd: repoRoot, encoding: "utf8", env: { PATH: process.env.PATH, ...values } },
    );
    return { ok: result.status === 0, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};

const scanAll = () => {
  let failed = false;
  for (const parent of ["apps", "packages"]) {
    const parentDir = path.join(repoRoot, parent);
    if (!fs.existsSync(parentDir)) continue;
    for (const name of fs.readdirSync(parentDir).toSorted()) {
      const dir = path.join(parentDir, name);
      if (!fs.existsSync(path.join(dir, ".env.schema"))) continue;
      const values = valuesWithOverrides(dir);
      const hasSecret = schemaItems(dir).some(({ key, sensitive }) => sensitive && values[key]);
      if (!hasSecret) continue;
      const result = scanStaged(dir, values);
      if (!result.ok) {
        failed = true;
        console.error(`env-schema: staged files leak a value of ${parent}/${name}`);
        console.error(result.output);
      }
    }
  }
  if (failed) process.exit(1);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, dir] = process.argv.slice(2);
  if (command === "scan" && !dir) {
    scanAll();
    process.exit(0);
  }
  if (command !== "check" || !dir) {
    console.error("usage: node scripts/env-schema.mjs check <projectDir> | scan");
    process.exit(2);
  }
  const values = valuesWithOverrides(dir);
  const result = checkValues(dir, values);
  if (!result.ok) {
    console.error(`env-schema: ${dir} (ENVIRONMENT=${values.ENVIRONMENT ?? "unset"}) is invalid`);
    console.error(result.output);
    process.exit(1);
  }
}
