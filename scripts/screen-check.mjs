#!/usr/bin/env node
// pnpm screen:check --account <id> [--stubs <file.mjs>]
//
// Opens this checkout's dashboard on real `dev` data with every write refused. It starts three
// servers beside the usual ones (8787, 3100): the engine, a stand-in in front of it, the dashboard.
// The stub file's default export gets `{ method, path, query, body, read }` and returns
// `{ data }`, `{ error, code?, status? }`, or nothing to let the request through.
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ACCESS_POWERS } from "../packages/contracts/src/elise/access/catalogue.ts";
import { parseArgs } from "./engine-call.mjs";
import { MODES, screenCheckEngine } from "./screen-check-engine.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORTS = { engine: 8797, standIn: 8798, dashboard: 3110 };
const TOKEN = "screen-check-local-token";
const dashboardUrl = `http://[::1]:${PORTS.dashboard}/`;
const stop = (message) => {
  console.error(`screen:check: ${message}`);
  process.exit(1);
};

const { flags } = parseArgs(process.argv.slice(2));
if (typeof flags.account !== "string") stop("pass --account <id> (pnpm -s --filter @repo/db-elise db:query)");
const stubs = typeof flags.stubs === "string" ? path.resolve(flags.stubs) : undefined;
if (stubs && !fs.existsSync(stubs)) stop(`no stub file at ${stubs}`);

const target = spawnSync("node", ["scripts/db-target.mjs", "status"], { cwd: root, encoding: "utf8" }).stdout;
const engineRows = target.split("\n").filter((row) => row.startsWith("apps/elise-engine-api/"));
if (engineRows.length !== 2 || !engineRows.every((row) => /\sdev$/.test(row)))
  stop("the engine does not point at Neon dev: run `pnpm db:target dev` first");
for (const port of Object.values(PORTS)) {
  const owner = spawnSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" }).stdout.trim();
  if (owner) stop(`port ${port} is taken by pid ${owner}: another screen:check may be running`);
}

const logs = path.join(root, ".review", "screen-check");
fs.mkdirSync(logs, { recursive: true });
const children = [];
const start = (name, app, args, env = {}) => {
  const out = fs.openSync(path.join(logs, `${name}.log`), "w");
  const child = spawn("pnpm", ["exec", ...args], {
    cwd: path.join(root, "apps", app),
    env: { ...process.env, ...env },
    stdio: ["ignore", out, out],
    detached: true,
  });
  child.on("exit", () => close(`the ${name} stopped: read ${path.join(logs, `${name}.log`)}`));
  children.push(child);
};
let closing = false;
const close = (reason) => {
  if (closing) return;
  closing = true;
  for (const child of children) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
  }
  if (reason) console.error(`screen:check: ${reason}`);
  process.exit(reason ? 1 : 0);
};
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => close());

const engineVars = {
  DASHBOARD_URL: `http://localhost:${PORTS.dashboard}`,
  SCAN_API_TOKEN: TOKEN,
  SOURCE_APP_SECRET: "",
  STRIPE_BRANDING_ICON_FILE_ID: "",
  STRIPE_BRANDING_LOGO_FILE_ID: "",
};
start(
  "engine",
  "elise-engine-api",
  [
    ...["wrangler", "dev", "--port", String(PORTS.engine), "--enable-containers=false", "--inspector-port", "9349"],
    ...Object.entries(engineVars).flatMap(([key, value]) => ["--var", `${key}:${value}`]),
  ],
  { ANTHROPIC_API_KEY: "unused" },
);
start(
  "dashboard",
  "elise-frontend-web",
  ["vite", "dev", "-c", "tools/vite/screen-check.config.ts", "--port", String(PORTS.dashboard), "--strictPort"],
  { SCREEN_CHECK_ENGINE_URL: `http://localhost:${PORTS.standIn}` },
);
screenCheckEngine({
  engineUrl: `http://localhost:${PORTS.engine}`,
  dashboardUrl,
  token: TOKEN,
  accountId: flags.account,
  powers: ACCESS_POWERS,
  stubs,
}).listen(PORTS.standIn);

const answers = async (url) => {
  try {
    return (await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5000) })).status > 0;
  } catch {
    return false;
  }
};
const deadline = Date.now() + 90_000;
for (const url of [`http://localhost:${PORTS.engine}/me`, dashboardUrl]) {
  while (!(await answers(url))) {
    if (Date.now() > deadline) close(`${url} did not answer in 90 s: read ${logs}`);
    await new Promise((done) => setTimeout(done, 500));
  }
}
const standIn = `http://[::1]:${PORTS.standIn}`;
console.log(
  [
    `ready. Open ${standIn}/__in once: it signs in and opens ${dashboardUrl}`,
    `modes: ${MODES.map((mode) => `${standIn}/__mode/${mode}`).join("  ")}`,
    `requests: ${standIn}/__log   sign out: ${standIn}/__out   logs: ${logs}`,
    stubs ? `stubs: ${stubs} (read again on save)` : "no stubs: every save is refused",
  ].join("\n"),
);
