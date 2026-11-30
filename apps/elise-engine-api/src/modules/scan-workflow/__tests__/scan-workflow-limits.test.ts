import { describe, expect, it } from "vitest";
import { SCANS_STALL_WINDOW_MS } from "#/constants";
import {
  SCAN_WORKFLOW_FULL_MAX_POLLS,
  SCAN_WORKFLOW_FULL_PHASE_MINUTES,
  SCAN_WORKFLOW_HEARTBEAT_EVERY_POLLS,
  SCAN_WORKFLOW_POLL_SECONDS,
  SCAN_WORKFLOW_POLL_STEP,
  SCAN_WORKFLOW_STEPS,
} from "#/modules/scan-workflow/constants";
import { maxPollsOf } from "#/modules/scan-workflow/lib";

const minutesOf = (polls: number) => (polls * SCAN_WORKFLOW_POLL_SECONDS) / 60;

const UNIT_MS = new Map([
  ["second", 1000],
  ["minute", 60 * 1000],
]);

// -----
// A unit other than seconds or minutes gives NaN, which no limit passes.
// -----
const msOf = (duration: string) => {
  const [count, unit] = duration.split(" ");
  return Number(count) * (UNIT_MS.get(unit.replace(/s$/, "")) ?? Number.NaN);
};

type StepConfig = {
  retries: { limit: number; delay: string; backoff?: string };
  timeout: string;
};

// -----
// Every attempt to its timeout, plus the waits between them.
// -----
const worstRunMs = ({ retries, timeout }: StepConfig) => {
  const delays = Array.from({ length: retries.limit }, (_unused, attempt) =>
    retries.backoff === "exponential" ? msOf(retries.delay) * 2 ** attempt : msOf(retries.delay),
  );
  return msOf(timeout) * (retries.limit + 1) + delays.reduce((sum, ms) => sum + ms, 0);
};

describe("the time limits of a scan", () => {
  it("gives a scan 90 minutes", () => {
    expect(minutesOf(SCAN_WORKFLOW_FULL_MAX_POLLS)).toBe(90);
  });

  it("gives the phases slots that add up to the full total, so none can take the time of the ones after it", () => {
    const slots = Object.values(SCAN_WORKFLOW_FULL_PHASE_MINUTES);
    expect(slots.reduce((sum, minutes) => sum + minutes, 0)).toBe(minutesOf(SCAN_WORKFLOW_FULL_MAX_POLLS));
  });

  it("waits 540 polls for a Scan in the cloud and, for a Runner Scan, 90 minutes of Phases plus the 10 minute queue timeout plus 20 minutes for the clone, the validators and the repair run", () => {
    expect(maxPollsOf(undefined)).toBe(540);
    expect(maxPollsOf("runner-1")).toBe(720);
    expect(minutesOf(maxPollsOf("runner-1"))).toBe(90 + 10 + 20);
  });

  // -----
  // A step that does not poll sends no heartbeat, so even its worst
  // run (every attempt to its timeout, plus the waits between them)
  // must end inside the stall window, or a live Scan would stall.
  // -----
  it.each(Object.entries(SCAN_WORKFLOW_STEPS))(
    "lets the %s step, with its retries, end inside the stall window",
    (_name, config) => {
      expect(worstRunMs(config)).toBeLessThan(SCANS_STALL_WINDOW_MS);
    },
  );

  it("sends the next heartbeat inside the stall window even when the poll that sent one and every poll up to the next run to their worst", () => {
    const gapMs =
      SCAN_WORKFLOW_HEARTBEAT_EVERY_POLLS * (SCAN_WORKFLOW_POLL_SECONDS * 1000 + worstRunMs(SCAN_WORKFLOW_POLL_STEP));

    expect(gapMs).toBeLessThan(SCANS_STALL_WINDOW_MS);
  });
});
