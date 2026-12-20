#!/usr/bin/env node
// node scripts/deploy-clean.mjs apps/<app> [ref] [--dry]
// Deploys a COMMITTED ref (default HEAD) from a temporary git worktree, so uncommitted
// edits in your working tree never ship, and the live Worker matches a commit you can
// return to. The normal deploy (scripts/deploy-app.mjs) runs the same steps in the working
// tree. --dry makes the worktree, prints the steps, and removes it.
// Live Worker: ask first.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDeployGate, describeGate } from "./deploy-ci-gate.mjs";
import { publishLiveTag } from "./deploy-publish.mjs";
import { DEPLOY_APPS, DEPLOY_STEPS, describeSteps, runSteps } from "./deploy-steps.mjs";

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const [app, ref = "HEAD", ...extra] = args.filter((arg) => arg !== "--dry");

if (!DEPLOY_APPS.includes(app) || ref.startsWith("-") || extra.length > 0) {
  console.error(`Usage: node scripts/deploy-clean.mjs ${DEPLOY_APPS.join("|")} [ref] [--dry]`);
  process.exit(2);
}

const LIVE_NAME = {
  "apps/elise-engine-api": "engine",
  "apps/elise-frontend-web": "dashboard",
  "apps/elise-marketing-web": "marketing",
};
const INSTALL = ["install", "--frozen-lockfile"];
const git = (...gitArgs) => {
  const result = spawnSync("git", gitArgs, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${gitArgs.join(" ")}: ${result.stderr.trim()}`);
  return result.stdout.trim();
};

if (spawnSync("git", ["config", "--bool", "core.bare"], { encoding: "utf8" }).stdout.trim() === "true") {
  console.error("deploy-clean: this checkout has core.bare=true, which is wrong here. Fix: git config core.bare false");
  process.exit(2);
}

const sha = git("rev-parse", "--verify", `${ref}^{commit}`);
const root = git("rev-parse", "--show-toplevel");

// Both forges must have built this commit green. --dry only reports; ALLOW_UNBUILT_DEPLOY=1 skips.
if (process.env.ALLOW_UNBUILT_DEPLOY === "1") {
  console.log("deploy-clean: ALLOW_UNBUILT_DEPLOY=1, CI gate skipped");
} else {
  const gate = checkDeployGate(sha);
  console.log(`deploy-clean: ${describeGate(gate)}`);
  if (!gate.ok && !dry) {
    console.error(
      `deploy-clean: refusing to deploy ${sha.slice(0, 7)}: both builds must pass first. Wait for them, or override with ALLOW_UNBUILT_DEPLOY=1`,
    );
    process.exit(1);
  }
}
const dir = mkdtempSync(join(tmpdir(), "elise-deploy-"));
let made = false;

try {
  git("worktree", "add", "--detach", dir, sha);
  made = true;
  console.log(`deploy-clean: ${app} from commit ${sha.slice(0, 7)} (${git("log", "-1", "--format=%s", sha)})`);
  if (dry) {
    console.log(
      `deploy-clean: --dry, would run in ${dir}\n${describeSteps([INSTALL])}\nthen in ${join(dir, app)}\n${describeSteps(DEPLOY_STEPS[app])}`,
    );
  } else {
    runSteps([INSTALL], dir);
    runSteps(DEPLOY_STEPS[app], join(dir, app));
    // The tag is the record of what is live: `git log live/engine..origin/main -- apps/elise-engine-api packages` lists what the next deploy ships.
    const tag = `live/${LIVE_NAME[app]}`;
    git("tag", "-f", tag, sha);
    console.log(`deploy-clean: deployed commit ${sha.slice(0, 7)}, tag ${tag} moved`);
    const published = publishLiveTag(tag);
    console[published.ok ? "log" : "warn"](`deploy-clean: ${published.note}`);
  }
} finally {
  if (made) spawnSync("git", ["worktree", "remove", "--force", dir], { cwd: root });
  rmSync(dir, { recursive: true, force: true });
}
