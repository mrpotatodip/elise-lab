import type { PlanDetails, Runner, ScanStatus } from "@repo/contracts/elise";
import { REPORT_FILE } from "#/modules/shared";

export const GETTING_STARTED_TASK_KEYS = [
  "demo",
  "install",
  "login",
  "git-access",
  "run",
  "first-scan",
  "report",
] as const;
export type GettingStartedTaskKey = (typeof GETTING_STARTED_TASK_KEYS)[number];

export type GettingStartedInput = {
  runners: readonly Pick<Runner, "pairedAt" | "lastSeenAt">[];
  scans: readonly Pick<ScanStatus, "status" | "files" | "artifacts" | "isDemo">[];
  hasDemo: boolean;
  demoSkipped: boolean;
  gitSkipped: boolean;
  dismissed: boolean;
};

export type GettingStartedTask = { key: GettingStartedTaskKey; done: boolean; skipped: boolean };

export type GettingStartedResult = {
  tasks: readonly GettingStartedTask[];
  show: boolean;
};

const hasReport = (scan: GettingStartedInput["scans"][number]): boolean =>
  scan.status === "succeeded" &&
  ((scan.files ?? []).includes(REPORT_FILE) ||
    (scan.artifacts ?? []).some((artifact) => artifact.name === REPORT_FILE));

const ownScans = (scans: GettingStartedInput["scans"]) => scans.filter((scan) => scan.isDemo !== true);

export const hasOwnReport = (scans: GettingStartedInput["scans"]): boolean => ownScans(scans).some(hasReport);

const hasPairedRunner = (runners: GettingStartedInput["runners"]) => runners.some((runner) => runner.pairedAt !== null);

export const hasSeenRunner = (runners: GettingStartedInput["runners"]) =>
  runners.some((runner) => runner.lastSeenAt !== null);

export function gettingStarted(input: GettingStartedInput): GettingStartedResult {
  const { runners, hasDemo, demoSkipped, gitSkipped, dismissed } = input;
  const own = ownScans(input.scans);
  const paired = hasPairedRunner(runners);
  const reported = hasOwnReport(input.scans);
  const done = {
    demo: hasDemo || demoSkipped,
    install: paired,
    login: paired,
    "git-access": gitSkipped,
    run: hasSeenRunner(runners),
    "first-scan": own.length > 0,
    report: reported,
  } satisfies Record<GettingStartedTaskKey, boolean>;
  const tasks = GETTING_STARTED_TASK_KEYS.map((key) => ({
    key,
    done: done[key],
    skipped: key === "demo" && demoSkipped && !hasDemo,
  }));
  return { tasks, show: !reported && !dismissed };
}

export const demoPromptShown = ({ hasDemo, demoSkipped }: Pick<GettingStartedInput, "hasDemo" | "demoSkipped">) =>
  !hasDemo && !demoSkipped;

export const demoCanScan = ({ plan, status, trial }: Pick<PlanDetails, "plan" | "status" | "trial">) =>
  plan === null ? trial === null || trial?.status === "active" : status === "active" || status === "past_due";

export type DemoNextStep = "plans" | "set-up-runner" | "ask-admin" | "first-scan";

type DemoNextStepInput = {
  canScan: boolean;
  runners: GettingStartedInput["runners"] | undefined;
  canSetUpRunners: boolean;
};

export function demoNextStep({ canScan, runners, canSetUpRunners }: DemoNextStepInput): DemoNextStep | null {
  if (!canScan) return "plans";
  if (!runners) return null;
  if (hasPairedRunner(runners)) return "first-scan";
  return canSetUpRunners ? "set-up-runner" : "ask-admin";
}
