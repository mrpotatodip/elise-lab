import { describe, expect, it } from "vitest";
import { SCANS_STALL_WINDOW_MS } from "#/constants";
import {
  SCAN_WORKFLOW_FULL_MAX_POLLS,
  SCAN_WORKFLOW_FULL_PHASE_MINUTES,
  SCAN_WORKFLOW_POLL_SECONDS,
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
    (_name, { retries, timeout }) => {
      const delays = Array.from({ length: retries.limit }, (_unused, attempt) =>
        "backoff" in retries && retries.backoff === "exponential"
          ? msOf(retries.delay) * 2 ** attempt
          : msOf(retries.delay),
      );
      const worstMs = msOf(timeout) * (retries.limit + 1) + delays.reduce((sum, ms) => sum + ms, 0);

      expect(worstMs).toBeLessThan(SCANS_STALL_WINDOW_MS);
    },
  );
});
