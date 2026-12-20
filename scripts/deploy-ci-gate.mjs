// The deploy gate: a commit ships only when the `check` workflow passed on GitHub AND on
// TanStack Source (the mirror pushes `main` there and Source CI builds it).
// Used by scripts/deploy-clean.mjs. ALLOW_UNBUILT_DEPLOY=1 skips it (Source down, hotfix).
import { spawnSync } from "node:child_process";

const WORKFLOW = "check";
const SOURCE_REPO = "source.tanstack.com/@mrpotato/elise-lab";
const SRC_BIN = process.env.SRC_BIN || `${process.env.HOME}/.source/bin/src`;

// Pure: the verdict for one forge from its `run list --json status,conclusion` rows.
// Any passing run counts (a rerun after a flaky failure is fine); a run still going says "wait".
export const judgeRuns = (runs) => {
  if (runs.some((run) => run.status === "completed" && run.conclusion === "success"))
    return { ok: true, note: "passed" };
  if (runs.some((run) => run.status !== "completed")) return { ok: false, note: "still running" };
  if (runs.length > 0) return { ok: false, note: `failed (${runs[0].conclusion})` };
  return { ok: false, note: "no run found for this commit" };
};

const listRuns = (command, args, sha) => {
  const result = spawnSync(command, [...args, "-w", WORKFLOW, "-c", sha, "--json", "status,conclusion"], {
    encoding: "utf8",
  });
  if (result.error || result.status !== 0) {
    return {
      ok: false,
      note: `could not ask (${(result.error?.message || result.stderr || "").trim().split("\n")[0]})`,
    };
  }
  try {
    return judgeRuns(JSON.parse(result.stdout));
  } catch {
    return { ok: false, note: "unreadable answer" };
  }
};

// Needs the full 40-character SHA: both CLIs match `--commit` exactly.
export const checkDeployGate = (sha) => {
  const github = listRuns("gh", ["run", "list"], sha);
  const source = listRuns(SRC_BIN, ["run", "list", "-R", SOURCE_REPO], sha);
  return { ok: github.ok && source.ok, github, source };
};

export const describeGate = (gate) => `GitHub check: ${gate.github.note}; Source check: ${gate.source.note}`;
