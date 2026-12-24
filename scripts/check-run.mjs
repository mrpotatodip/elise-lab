import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { LINE_WIDTH, TAIL_LINES } from "./check-output.mjs";
import { passCache } from "./check-passed.mjs";

// A hung project fails with its name instead of holding the run forever.
const PROJECT_TIMEOUT_MS = (Number.parseFloat(process.env.CHECK_PROJECT_TIMEOUT_MIN ?? "") || 20) * 60_000;
const LOCK_HELD = "ELISE_CHECK_LOCK_HELD";

// The pre-commit hook sets GIT_DIR and GIT_INDEX_FILE. A test that runs
// `git init` in a temp folder with them set writes to the real repo (#970
// set core.bare=true that way), so no project check inherits them.
export const checkEnv = (env, slots) => {
  const clean = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith("GIT_")));
  // Each project's test runner would start one worker per core on top of the
  // projects running side by side; share the cores out instead.
  const workers = String(Math.max(1, Math.floor(os.availableParallelism() / slots)));
  return {
    VITEST_MAX_WORKERS: workers,
    NEXTEST_TEST_THREADS: workers,
    CARGO_BUILD_JOBS: workers,
    ...clean,
    [LOCK_HELD]: "1",
  };
};

const children = new Set();
const killGroup = (child) => {
  try {
    if (process.platform === "win32") child.kill("SIGKILL");
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // already gone
  }
};
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    for (const child of children) killGroup(child);
    process.exit(130);
  });
}

const runCheck = (dir, env) =>
  new Promise((resolve) => {
    const projectStarted = Date.now();
    let output = "";
    // detached: the project's check gets its own process group, so a timeout kills its test workers too.
    const child = spawn("pnpm", ["--dir", dir, "run", "--if-present", "check"], {
      stdio: ["ignore", "pipe", "pipe"],
      env,
      detached: process.platform !== "win32",
    });
    children.add(child);
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    let extra = "";
    const timer = setTimeout(() => {
      extra = `\ntimed out after ${PROJECT_TIMEOUT_MS / 60_000} min (CHECK_PROJECT_TIMEOUT_MIN): killed`;
      killGroup(child);
    }, PROJECT_TIMEOUT_MS);
    const finish = (status, more = "") => {
      clearTimeout(timer);
      children.delete(child);
      resolve({ dir, status: extra ? 1 : status, output: output + extra + more, ms: Date.now() - projectStarted });
    };
    child.on("error", (error) => finish(1, `\n${error.message}`));
    child.on("close", (status) => finish(status));
  });

// One full check at a time per repo, across worktrees: two implementers, the
// pre-commit hook and other sessions running side by side pushed the load
// past 70 and turned slow tests into timeouts. The second run waits.
const lockPath = () => {
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" });
  return common.status === 0 ? path.join(common.stdout.trim(), "elise-check.lock") : undefined;
};

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

const lockOwner = (lock) => {
  try {
    return Number.parseInt(fs.readFileSync(path.join(lock, "pid"), "utf8"), 10) || undefined;
  } catch {
    return undefined;
  }
};

// A lock with no pid file yet is fresh; one that stays empty lost its owner between mkdir and write.
const lockAgeMs = (lock) => {
  try {
    return Date.now() - fs.statSync(lock).mtimeMs;
  } catch {
    return Infinity;
  }
};

// Names the holder, so a waiting session can tell a check that is nearly done from a stuck one
// and ask the person running it.
const describeHolder = (lock, pid) => {
  try {
    const { cwd, since } = JSON.parse(fs.readFileSync(path.join(lock, "holder.json"), "utf8"));
    return `pid ${pid || "?"} in ${cwd}, running ${Math.round((Date.now() - since) / 60_000)} min`;
  } catch {
    return `pid ${pid || "?"}`;
  }
};

const REPORT_EVERY_MS = 5 * 60_000;

const takeLock = async () => {
  if (process.env.CI || process.env[LOCK_HELD]) return () => {};
  const lock = lockPath();
  if (!lock) return () => {};
  let told = false;
  let toldAt = 0;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      fs.writeFileSync(path.join(lock, "pid"), String(process.pid));
      fs.writeFileSync(path.join(lock, "holder.json"), JSON.stringify({ cwd: process.cwd(), since: Date.now() }));
      const release = () => fs.rmSync(lock, { recursive: true, force: true });
      process.on("exit", release);
      return release;
    } catch (error) {
      if (error.code !== "EEXIST") return () => {};
    }
    const pid = lockOwner(lock);
    if (pid === undefined ? lockAgeMs(lock) > 10_000 : !alive(pid)) {
      fs.rmSync(lock, { recursive: true, force: true });
      continue;
    }
    if (!told || Date.now() - toldAt > REPORT_EVERY_MS) {
      console.error(`waiting for another check to finish (${describeHolder(lock, pid)}, lock ${lock})`);
      told = true;
      toldAt = Date.now();
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
};

const HEAVIEST = ["apps/elise-engine-api", "apps/elise-runner-cli"];
// Two at a time: each project's compiler and test workers already use several cores, and five
// side by side on a 10-core, 16 GB machine took about twice as long as two.
const concurrency = () => {
  const set = Number.parseInt(process.env.CHECK_CONCURRENCY ?? "", 10);
  return set > 0 ? set : 2;
};

const runAll = async (dirs) => {
  const results = new Array(dirs.length);
  const order = dirs
    .map((dir, index) => ({ dir, index, rank: HEAVIEST.indexOf(dir) }))
    .sort(
      (a, b) =>
        (a.rank === -1 ? HEAVIEST.length : a.rank) - (b.rank === -1 ? HEAVIEST.length : b.rank) || a.index - b.index,
    );
  let next = 0;
  const slots = Math.min(concurrency(), dirs.length);
  const env = checkEnv(process.env, Math.max(1, slots));
  const worker = async () => {
    while (next < order.length) {
      const { dir, index } = order[next++];
      // Asked after the lock: a check that just ran in another session counts.
      const cache = passCache(dir);
      if (cache.seen()) {
        results[index] = { dir, status: 0, output: "", ms: 0, unchanged: true };
        continue;
      }
      results[index] = await runCheck(dir, env);
      if (results[index].status === 0) cache.record();
    }
  };
  await Promise.all(Array.from({ length: slots }, worker));
  return results;
};

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

const failureOf = ({ dir, output }) => {
  const tail = output
    .split("\n")
    .filter(Boolean)
    .slice(-TAIL_LINES)
    .map((l) => l.slice(0, LINE_WIDTH));
  return `${dir}: check failed\n${tail.join("\n")}`;
};

export const runProjects = async (dirs) => {
  const present = dirs.filter((dir) => fs.existsSync(`${dir}/package.json`));
  const release = present.length ? await takeLock() : () => {};
  const started = Date.now();
  const results = await runAll(present).finally(release);
  const timings = results.map(
    (r) => `${r.dir}  ${seconds(r.ms)}  ${r.unchanged ? "unchanged" : r.status === 0 ? "ok" : "fail"}`,
  );
  return {
    ran: results.length,
    unchanged: results.filter((r) => r.unchanged).length,
    timings: [...timings, `total  ${seconds(Date.now() - started)}`],
    failures: results.filter((r) => r.status !== 0).map(failureOf),
  };
};
