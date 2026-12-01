import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { memoryScanResults } from "#/__tests__/memory-scan-results";
import { recordScanResultsSvc } from "#/modules/scan-records/handlers";
import type { ScanParams } from "#/schemas";

const paramsOf = (scanId: string): ScanParams => ({
  scanId,
  accountId: "acme",
  repo: "https://github.com/octocat/Hello-World",
  options: { skill: "full", model: "claude-haiku-5-5", effort: "low", profile: "quick", maxBudgetUsd: 1 },
  createdAt: "2026-11-01T00:00:00.000Z",
});

const RESULTS = { status: "succeeded", error: null, usage: null } as const;

// -----
// ADR 0021: the first end is final, so results sent for a Scan that
// has already ended are dropped, whether it ended before the record
// step read it or while its results were being sealed.
// -----
describe("recording a Scan's results through the results port", () => {
  it.each(["queued", "running"] as const)("writes the results of a %s Scan", async (state) => {
    const port = memoryScanResults({ [`live-${state}`]: state });

    await Effect.runPromise(recordScanResultsSvc(port, paramsOf(`live-${state}`), RESULTS));

    expect(port.written(`live-${state}`)).toEqual(RESULTS);
  });

  it.each(["succeeded", "failed", "stopped"] as const)(
    "drops the results sent for a Scan that already ended as %s",
    async (ended) => {
      const port = memoryScanResults({ [`ended-${ended}`]: ended });

      await Effect.runPromise(recordScanResultsSvc(port, paramsOf(`ended-${ended}`), RESULTS));

      expect(port.written(`ended-${ended}`)).toBeNull();
    },
  );

  it.each(["succeeded", "failed", "stopped"] as const)(
    "drops the results of a Scan that ended as %s while they were sealed",
    async (ended) => {
      const port = memoryScanResults({ racing: "running" }, { endsWhileSealing: ended });

      await Effect.runPromise(recordScanResultsSvc(port, paramsOf("racing"), RESULTS));

      expect(port.written("racing")).toBeNull();
    },
  );
});
