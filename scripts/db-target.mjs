#!/usr/bin/env node
// pnpm db:target            which database local tools use now
// pnpm db:target dev        point local tools at the Neon `dev` branch
// pnpm db:target live       point them back at production
// pnpm db:target reset-dev  copy production's current data over the `dev` branch (undoes test damage)
//
// "Local tools" are the engine under `wrangler dev` (.dev.vars DATABASE_URL, and .env for the
// Hyperdrive tenant connection), the db-elise scripts (packages/db-elise/.env) and the dashboard
// (.dev.vars ELISE_ENGINE_URL: the local engine on dev, the deployed one on live).
// Chef's api (.dev.vars DATABASE_URL), when that file exists: the branch on dev, nothing on live.
// Connection strings come from `neonctl` (signed in on this machine) and are never printed.
// Only the named keys change; every other line of each file stays as it is.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  engineVars: "apps/elise-engine-api/.dev.vars",
  engineEnv: "apps/elise-engine-api/.env",
  dbEnv: "packages/db-elise/.env",
  dashboardVars: "apps/elise-frontend-web/.dev.vars",
  chefVars: "apps/elise-chef-api/.dev.vars",
};
const BRANCH = { dev: "dev", live: "production" };
const OWNER_ROLE = "neondb_owner";
const APP_ROLE = "elise_app";
const DATABASE = "neondb";
const HYPERDRIVE_KEY = "CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_TENANT";
const ENGINE_URL = { dev: "http://localhost:8787", live: "https://api.eliselab.com" };

const abs = (file) => path.join(root, file);
const read = (file) => (fs.existsSync(abs(file)) ? fs.readFileSync(abs(file), "utf8") : null);
const getKey = (text, key) =>
  text
    ?.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, "") ?? null;

// Sets (or, with value null, removes) one key, writing through a temp file so a crash leaves the old file.
function setKey(file, key, value) {
  const text = read(file) ?? "";
  const line = new RegExp(`^${key}=.*(?:\\n|$)`, "m");
  let next;
  if (value === null) next = text.replace(line, "");
  else if (line.test(text)) next = text.replace(line, (old) => `${key}=${value}${old.endsWith("\n") ? "\n" : ""}`);
  else next = `${text}${text && !text.endsWith("\n") ? "\n" : ""}${key}=${value}\n`;
  if (next === text) return;
  const tmp = `${abs(file)}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, next, { mode: 0o600 });
  fs.renameSync(tmp, abs(file));
}

// `pnpm worktree:env` links a worktree's env files to the main checkout's. Switching through a link would
// point every other session at the new database, so a link becomes a private copy first.
function privatize(files) {
  for (const file of files) {
    if (!fs.existsSync(abs(file)) || !fs.lstatSync(abs(file)).isSymbolicLink()) continue;
    const text = fs.readFileSync(abs(file), "utf8");
    fs.unlinkSync(abs(file));
    fs.writeFileSync(abs(file), text, { mode: 0o600 });
    console.log(`${file}: was a link to the main checkout, now a private copy`);
  }
}

function neon(args) {
  const run = spawnSync("npx", ["-y", "neonctl", ...args], { cwd: root, encoding: "utf8" });
  if (run.status !== 0) {
    console.error(`neonctl ${args[0]} failed. Signed in? Try \`npx neonctl auth\`.`);
    console.error(
      run.stderr
        .split("\n")
        .filter((l) => l && !l.includes("npm warn"))
        .slice(-5)
        .join("\n"),
    );
    process.exit(1);
  }
  return run.stdout.trim();
}
const neonJson = (args) => JSON.parse(neon([...args, "--output", "json"]));

const endpointOf = (url) => {
  try {
    return new URL(url).hostname.split(".")[0].replace(/-pooler$/, "");
  } catch {
    return null;
  }
};

// The Neon project is the one that owns the endpoint packages/db-elise/.env points at now.
function findProject() {
  const endpoint = endpointOf(getKey(read(FILES.dbEnv), "DATABASE_URL"));
  if (!endpoint) {
    console.error(`${FILES.dbEnv} has no DATABASE_URL to find the Neon project from.`);
    process.exit(1);
  }
  for (const project of neonJson(["projects", "list"]).projects ?? []) {
    const endpoints = JSON.parse(neon(["api", `/projects/${project.id}/endpoints`])).endpoints;
    const hit = endpoints.find((e) => e.id === endpoint);
    if (hit) {
      const branches = neonJson(["branches", "list", "--project-id", project.id]);
      const byId = new Map(branches.map((b) => [b.id, b.name]));
      const branchOfEndpoint = new Map(endpoints.map((e) => [e.id, byId.get(e.branch_id)]));
      return { id: project.id, branches, branchOfEndpoint };
    }
  }
  console.error(`No Neon project you can see owns endpoint ${endpoint}.`);
  process.exit(1);
}

function connection(project, branch, role) {
  return neon([
    "connection-string",
    branch,
    "--project-id",
    project.id,
    "--role-name",
    role,
    "--database-name",
    DATABASE,
  ]);
}

function status(project) {
  const where = (url) => (url ? (project.branchOfEndpoint.get(endpointOf(url)) ?? "unknown host") : "not set");
  const rows = [
    [`${FILES.engineVars} DATABASE_URL`, where(getKey(read(FILES.engineVars), "DATABASE_URL"))],
    [`${FILES.engineEnv} ${HYPERDRIVE_KEY}`, where(getKey(read(FILES.engineEnv), HYPERDRIVE_KEY))],
    [`${FILES.dbEnv} DATABASE_URL`, where(getKey(read(FILES.dbEnv), "DATABASE_URL"))],
    [`${FILES.dashboardVars} ELISE_ENGINE_URL`, getKey(read(FILES.dashboardVars), "ELISE_ENGINE_URL") ?? "not set"],
    [`${FILES.chefVars} DATABASE_URL`, where(getKey(read(FILES.chefVars), "DATABASE_URL"))],
  ];
  const width = Math.max(...rows.map(([k]) => k.length));
  for (const [k, v] of rows) console.log(`${k.padEnd(width)}  ${v}`);
  const dev = project.branches.find((b) => b.name === BRANCH.dev);
  if (dev) console.log(`\n\`dev\` branch data copied from production at ${dev.parent_timestamp ?? dev.created_at}`);
}

function point(project, target) {
  const branch = BRANCH[target];
  const absent = [FILES.engineVars, FILES.dbEnv, FILES.dashboardVars].filter((f) => !fs.existsSync(abs(f)));
  if (absent.length) {
    console.error(`Missing ${absent.join(", ")}. In a worktree, copy them from the main checkout first.`);
    process.exit(1);
  }
  if (!project.branches.some((b) => b.name === branch)) {
    console.error(`No Neon branch named "${branch}".`);
    process.exit(1);
  }
  privatize(Object.values(FILES));
  const owner = connection(project, branch, OWNER_ROLE);
  setKey(FILES.engineVars, "DATABASE_URL", owner);
  setKey(FILES.dbEnv, "DATABASE_URL", owner);
  // On live the local engine gets no tenant connection, so `wrangler dev` cannot write production tenant rows.
  setKey(FILES.engineEnv, HYPERDRIVE_KEY, target === "dev" ? connection(project, branch, APP_ROLE) : null);
  setKey(FILES.dashboardVars, "ELISE_ENGINE_URL", ENGINE_URL[target]);
  // Chef has no deployed api to protect production from, so on live its local api gets no database at all.
  if (fs.existsSync(abs(FILES.chefVars))) setKey(FILES.chefVars, "DATABASE_URL", target === "dev" ? owner : null);
  console.log(`Local tools now use the ${branch} branch.\n`);
  status(project);
  if (target === "dev") {
    console.log("\nRestart `pnpm dev` (engine and dashboard) so they read the new values.");
    console.log("db:query, db:exec, db:migrate and db:set-password now act on `dev`, not live.");
  } else {
    console.log("\nRestart `pnpm dev`. The db-elise scripts act on the LIVE database again.");
  }
}

const command = process.argv[2] ?? "status";
if (!["status", "dev", "live", "reset-dev"].includes(command)) {
  console.error("usage: pnpm db:target [status|dev|live|reset-dev]");
  process.exit(2);
}
const project = findProject();
if (command === "status") status(project);
else if (command === "reset-dev") {
  neon(["branches", "reset", BRANCH.dev, "--parent", "--project-id", project.id]);
  console.log("`dev` now holds a fresh copy of production. Test logins and dev-only migrations are gone.\n");
  status(findProject());
} else point(project, command);
