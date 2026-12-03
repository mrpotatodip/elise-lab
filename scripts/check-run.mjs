import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { LINE_WIDTH, TAIL_LINES } from "./check-output.mjs";

const runCheck = (dir) =>
  new Promise((resolve) => {
    const projectStarted = Date.now();
    let output = "";
    const child = spawn("pnpm", ["--dir", dir, "run", "--if-present", "check"], { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    const finish = (status, extra = "") =>
      resolve({ dir, status, output: output + extra, ms: Date.now() - projectStarted });
    child.on("error", (error) => finish(1, `\n${error.message}`));
    child.on("close", (status) => finish(status));
  });

const HEAVIEST = ["apps/elise-engine-api", "apps/elise-runner-cli"];
const concurrency = () => {
  const set = Number.parseInt(process.env.CHECK_CONCURRENCY ?? "", 10);
  return set > 0 ? set : Math.max(2, Math.floor(os.availableParallelism() / 2));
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
  const worker = async () => {
    while (next < order.length) {
      const { dir, index } = order[next++];
      results[index] = await runCheck(dir);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency(), dirs.length) }, worker));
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
  const started = Date.now();
  const results = await runAll(dirs.filter((dir) => fs.existsSync(`${dir}/package.json`)));
  const timings = results.map((r) => `${r.dir}  ${seconds(r.ms)}  ${r.status === 0 ? "ok" : "fail"}`);
  return {
    ran: results.length,
    timings: [...timings, `total  ${seconds(Date.now() - started)}`],
    failures: results.filter((r) => r.status !== 0).map(failureOf),
  };
};
