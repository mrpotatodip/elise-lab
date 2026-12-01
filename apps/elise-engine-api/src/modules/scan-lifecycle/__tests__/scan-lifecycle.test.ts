import { describe, expect, it } from "vitest";
import { isLiveScanState, scanWritesAllowedOf } from "#/modules/scan-lifecycle";

// -----
// ADR 0021: a queued or running Scan takes every write; once it has
// ended (succeeded, failed or stopped) only what it spent may still be written.
// -----
describe("Scan lifecycle", () => {
  it.each([
    ["queued", true, "all"],
    ["running", true, "all"],
    ["succeeded", false, "spend"],
    ["failed", false, "spend"],
    ["stopped", false, "spend"],
  ] as const)("a %s Scan: live %s, may write %s", (state, live, writes) => {
    expect({ live: isLiveScanState(state), writes: scanWritesAllowedOf(state) }).toEqual({ live, writes });
  });
});
