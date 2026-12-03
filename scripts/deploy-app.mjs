#!/usr/bin/env node
// node scripts/deploy-app.mjs apps/<app> [--dry]
// What `pnpm --filter <app> run deploy` runs: the deploy guard, then the app's steps
// (scripts/deploy-steps.mjs) in the working tree. --dry runs the guard and prints the
// steps. Any other argument stops it, so a mistyped dry run never deploys.
// Live Worker: ask first.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEPLOY_APPS, DEPLOY_STEPS, describeSteps, runSteps } from "./deploy-steps.mjs";

const [app, ...flags] = process.argv.slice(2);

if (!DEPLOY_APPS.includes(app) || flags.some((flag) => flag !== "--dry")) {
  console.error(`Usage: node scripts/deploy-app.mjs ${DEPLOY_APPS.join("|")} [--dry]`);
  process.exit(2);
}

const root = fileURLToPath(new URL("..", import.meta.url));
const guard = spawnSync("node", [join(root, "scripts/deploy-guard.mjs"), app], { cwd: root, stdio: "inherit" });
if (guard.status !== 0) process.exit(guard.status ?? 1);

if (flags.includes("--dry")) {
  console.log(`deploy: --dry, would run in ${join(root, app)}\n${describeSteps(DEPLOY_STEPS[app])}`);
} else {
  runSteps(DEPLOY_STEPS[app], join(root, app));
}
