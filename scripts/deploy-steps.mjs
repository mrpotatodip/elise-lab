import { spawnSync } from "node:child_process";

const WRANGLER_DEPLOY = ["exec", "wrangler", "deploy"];

export const DEPLOY_STEPS = {
  "apps/elise-engine-api": [[...WRANGLER_DEPLOY, "--containers-rollout=none"]],
  "apps/elise-frontend-web": [["exec", "vite", "build"], WRANGLER_DEPLOY],
  "apps/elise-marketing-web": [["exec", "astro", "build"], WRANGLER_DEPLOY],
};

export const DEPLOY_APPS = Object.keys(DEPLOY_STEPS);

export const describeSteps = (steps) => steps.map((args, index) => `  ${index + 1}. pnpm ${args.join(" ")}`).join("\n");

export const runSteps = (steps, cwd) => {
  for (const args of steps) {
    const result = spawnSync("pnpm", args, { cwd, stdio: "inherit" });
    if (result.status !== 0) throw new Error(`pnpm ${args.join(" ")} exited with ${result.status}`);
  }
};
