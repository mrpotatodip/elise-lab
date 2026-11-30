import { describe, expect, it } from "vitest";
import {
  demoCanScan,
  demoNextStep,
  demoPromptShown,
  gettingStarted,
  type GettingStartedInput,
} from "#/modules/getting-started/utils/getting-started";

const NONE: GettingStartedInput = {
  runners: [],
  scans: [],
  hasDemo: false,
  demoSkipped: false,
  gitSkipped: false,
  dismissed: false,
};
const CONNECTED = { pairedAt: "2026-11-20T09:00:00.000Z", lastSeenAt: "2026-11-20T09:01:00.000Z" };
const PAIRED = { pairedAt: "2026-11-20T09:00:00.000Z", lastSeenAt: null };
const WAITING = { pairedAt: null, lastSeenAt: null };
const scan = (status: "queued" | "running" | "succeeded" | "failed" | "stopped", files: string[] | null = null) => ({
  status,
  files,
  artifacts: null,
});

describe("gettingStarted", () => {
  it.each([
    ["no Runner and no Scan", NONE, [false, false, false, false, false, false, false], true],
    [
      "a Runner that never paired",
      { ...NONE, runners: [WAITING] },
      [false, false, false, false, false, false, false],
      true,
    ],
    [
      "a Paired Runner that never connected",
      { ...NONE, runners: [PAIRED] },
      [false, true, true, false, false, false, false],
      true,
    ],
    [
      "a Runner that connected long ago and is now offline",
      { ...NONE, runners: [PAIRED, { ...CONNECTED, lastSeenAt: "2026-01-01T09:00:00.000Z" }] },
      [false, true, true, false, true, false, false],
      true,
    ],
    [
      "a Scan that is running",
      { ...NONE, runners: [CONNECTED], scans: [scan("running")] },
      [false, true, true, false, true, true, false],
      true,
    ],
    [
      "a Scan that failed",
      { ...NONE, runners: [CONNECTED], scans: [scan("failed")] },
      [false, true, true, false, true, true, false],
      true,
    ],
    [
      "a Scan that was stopped",
      { ...NONE, runners: [CONNECTED], scans: [scan("stopped")] },
      [false, true, true, false, true, true, false],
      true,
    ],
    [
      "a Scan that succeeded with no Report",
      { ...NONE, runners: [CONNECTED], scans: [scan("succeeded", ["findings.json"])] },
      [false, true, true, false, true, true, false],
      true,
    ],
    [
      "a Scan with a Report",
      { ...NONE, runners: [CONNECTED], scans: [scan("succeeded", ["REPORT.md"])] },
      [false, true, true, false, true, true, true],
      false,
    ],
    [
      "a git task that was skipped",
      { ...NONE, gitSkipped: true },
      [false, false, false, true, false, false, false],
      true,
    ],
    [
      "a card that was dismissed before a Report",
      { ...NONE, runners: [CONNECTED], dismissed: true },
      [false, true, true, false, true, false, false],
      false,
    ],
    [
      "a card that was dismissed and a Report exists",
      { ...NONE, scans: [scan("succeeded", ["REPORT.md"])], dismissed: true },
      [false, false, false, false, false, true, true],
      false,
    ],
    [
      "a Report with the git task never skipped",
      { ...NONE, scans: [scan("succeeded", ["REPORT.md"])] },
      [false, false, false, false, false, true, true],
      false,
    ],
    [
      "the Demo Repo's Report, which is not a first Report",
      { ...NONE, hasDemo: true, scans: [{ ...scan("succeeded", ["REPORT.md"]), isDemo: true }] },
      [true, false, false, false, false, false, false],
      true,
    ],
  ] satisfies [string, GettingStartedInput, boolean[], boolean][])("for %s", (_name, input, done, show) => {
    const result = gettingStarted(input);
    expect(result.tasks.map((task) => task.done)).toEqual(done);
    expect(result.show).toBe(show);
  });

  it.each([
    ["absent: no Demo Repo and no Skip", false, false, { done: false, skipped: false }],
    ["skipped", false, true, { done: true, skipped: true }],
    ["done: the Account has a Demo Repo", true, false, { done: true, skipped: false }],
    ["done after an earlier Skip", true, true, { done: true, skipped: false }],
  ])("lists the demo task first, %s", (_name, hasDemo, demoSkipped, state) => {
    expect(gettingStarted({ ...NONE, hasDemo, demoSkipped }).tasks[0]).toEqual({ key: "demo", ...state });
  });
});

describe("demoPromptShown", () => {
  it.each([
    ["an Account that never answered it", false, false, true],
    ["an Account that skipped it", false, true, false],
    ["an Account that has the Demo Repo", true, false, false],
  ])("for %s", (_name, hasDemo, demoSkipped, shown) => {
    expect(demoPromptShown({ hasDemo, demoSkipped })).toBe(shown);
  });
});

describe("demoCanScan", () => {
  const plan = {
    key: "runner",
    label: "Runner",
    monthlyPriceUsd: 35,
    includedCreditUsd: 0,
    carryCapUsd: null,
    keySource: "account" as const,
    scanAllowance: null,
    maxMembers: 5,
  };

  it.each([
    ["no Plan, from an engine with no trial field", { plan: null, status: null }, false],
    ["no Plan and a Trial not started", { plan: null, status: null, trial: null }, true],
    ["a running Trial", { plan: null, status: null, trial: { status: "active" as const, endsAt: "" } }, true],
    ["an ended Trial", { plan: null, status: null, trial: { status: "used" as const, endsAt: "" } }, false],
    ["an active Plan", { plan, status: "active" as const }, true],
    ["a Plan whose payment just failed", { plan, status: "past_due" as const }, true],
    ["a canceled Plan", { plan, status: "canceled" as const }, false],
  ])("for %s", (_name, details, expected) => {
    expect(demoCanScan(details)).toBe(expected);
  });
});

describe("demoNextStep", () => {
  it.each([
    ["an Account with no Plan", false, undefined, true, "plans"],
    ["a Plan while the Runners load", true, undefined, true, null],
    ["a Plan and no paired Runner", true, [WAITING], true, "set-up-runner"],
    ["a Plan, no Runner and a login that cannot add one", true, [], false, "ask-admin"],
    ["a Plan and a paired Runner", true, [CONNECTED], false, "first-scan"],
  ])("after the Replay, for %s", (_name, canScan, runners, canSetUpRunners, step) => {
    expect(demoNextStep({ canScan, runners, canSetUpRunners })).toBe(step);
  });
});
