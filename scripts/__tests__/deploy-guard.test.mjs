import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const guard = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../deploy-guard.mjs");
const APP = "apps/web";
const repo = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-guard-"));
const git = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });

for (const dir of [APP, "packages/shared"]) {
  fs.mkdirSync(path.join(repo, dir), { recursive: true });
  fs.writeFileSync(path.join(repo, dir, "tracked.txt"), "a\n");
}
git("init", "-q");
git("add", "-A");
git("commit", "-q", "-m", "first");

afterEach(() => git("checkout", "-q", "--", "."));
after(() => fs.rmSync(repo, { recursive: true, force: true }));

const guardFromAppFolder = (env = {}) =>
  spawnSync("node", [guard, APP], {
    cwd: path.join(repo, APP),
    env: { ...process.env, ALLOW_DIRTY_DEPLOY: "", ...env },
    encoding: "utf8",
  });

describe("deploy guard, run from the app folder as the deploy script runs it", () => {
  for (const file of [`${APP}/tracked.txt`, "packages/shared/tracked.txt"]) {
    it(`refuses an uncommitted edit in ${file}`, () => {
      fs.writeFileSync(path.join(repo, file), "b\n");
      const result = guardFromAppFolder();
      assert.equal(result.status, 1);
      assert.match(result.stderr, new RegExp(file));
    });
  }

  it("lets the edit ship with ALLOW_DIRTY_DEPLOY=1", () => {
    fs.writeFileSync(path.join(repo, APP, "tracked.txt"), "b\n");
    const result = guardFromAppFolder({ ALLOW_DIRTY_DEPLOY: "1" });
    assert.equal(result.status, 0);
    assert.match(result.stderr, /shipping 1 uncommitted change/);
  });
});
