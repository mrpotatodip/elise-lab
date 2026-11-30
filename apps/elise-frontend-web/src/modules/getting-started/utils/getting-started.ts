import type { Runner, ScanStatus } from "@repo/contracts/elise";
import { REPORT_FILE } from "#/modules/shared";

export const GETTING_STARTED_TASK_KEYS = ["install", "login", "git-access", "run", "first-scan", "report"] as const;
export type GettingStartedTaskKey = (typeof GETTING_STARTED_TASK_KEYS)[number];

export type GettingStartedInput = {
  runners: readonly Pick<Runner, "pairedAt" | "lastSeenAt">[];
  scans: readonly Pick<ScanStatus, "status" | "files" | "artifacts">[];
  gitSkipped: boolean;
  dismissed: boolean;
};

export type GettingStartedTask = { key: GettingStartedTaskKey; done: boolean };

export type GettingStartedResult = {
  tasks: readonly GettingStartedTask[];
  show: boolean;
};

const hasReport = (scan: GettingStartedInput["scans"][number]): boolean =>
  scan.status === "succeeded" &&
  ((scan.files ?? []).includes(REPORT_FILE) ||
    (scan.artifacts ?? []).some((artifact) => artifact.name === REPORT_FILE));

export const hasOwnReport = (scans: GettingStartedInput["scans"]): boolean => scans.some(hasReport);

export const hasSeenRunner = (runners: GettingStartedInput["runners"]) =>
  runners.some((runner) => runner.lastSeenAt !== null);

export function gettingStarted({ runners, scans, gitSkipped, dismissed }: GettingStartedInput): GettingStartedResult {
  const paired = runners.some((runner) => runner.pairedAt !== null);
  const reported = hasOwnReport(scans);
  const done = {
    install: paired,
    login: paired,
    "git-access": gitSkipped,
    run: hasSeenRunner(runners),
    "first-scan": scans.length > 0,
    report: reported,
  } satisfies Record<GettingStartedTaskKey, boolean>;
  return { tasks: GETTING_STARTED_TASK_KEYS.map((key) => ({ key, done: done[key] })), show: !reported && !dismissed };
}
