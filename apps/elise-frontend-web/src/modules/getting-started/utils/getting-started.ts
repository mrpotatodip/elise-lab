import type { PlanDetails, Runner, ScanStatus } from "@repo/contracts/elise";
import { REPORT_FILE } from "#/modules/shared";

export const GETTING_STARTED_TASK_KEYS = ["demo", "install", "login", "git-access", "first-scan", "report"] as const;
export type GettingStartedTaskKey = (typeof GETTING_STARTED_TASK_KEYS)[number];

export type GettingStartedInput = {
  runners: readonly Pick<Runner, "pairedAt">[];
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

export function gettingStarted(input: GettingStartedInput): GettingStartedResult {
  const { runners, hasDemo, demoSkipped, gitSkipped, dismissed } = input;
  const own = input.scans.filter((scan) => scan.isDemo !== true);
  const paired = runners.some((runner) => runner.pairedAt !== null);
  const reported = own.some(hasReport);
  const done = {
    demo: hasDemo || demoSkipped,
    install: paired,
    login: paired,
    "git-access": gitSkipped,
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

export const demoHasPlan = ({ plan, status }: Pick<PlanDetails, "plan" | "status">) =>
  plan !== null && (status === "active" || status === "past_due");

const STEPS_AFTER_DEMO = ["install", "login", "first-scan"] as const;

export type DemoNextStep = "plans" | (typeof STEPS_AFTER_DEMO)[number];

export function demoNextStep(hasPlan: boolean, tasks: readonly GettingStartedTask[] | null): DemoNextStep {
  if (!hasPlan) return "plans";
  const open = STEPS_AFTER_DEMO.find((key) => tasks?.some((task) => task.key === key && !task.done));
  return open ?? "first-scan";
}
