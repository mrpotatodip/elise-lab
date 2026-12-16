import { describe, expect, it } from "vitest";
import type { DiffEntry } from "#/modules/scan/schemas";
import { hasScanComparison } from "#/modules/scan/utils/scan-comparison";
import { scanFixCheckView } from "#/modules/scan/utils/scan-fix-check";
import { scanNoSummaryText } from "#/modules/scan/utils/scan-format";

const FIRST = "1a2b3c4d-0000-4000-8000-000000000000";

const problem = (fingerprint: string): DiffEntry => ({
  fingerprint,
  status: "confirmed",
  severity: "high",
  title: `Problem ${fingerprint}`,
  class: "injection",
  file: "src/db.ts",
  line: 3,
});

type Compared = Parameters<typeof hasScanComparison>[0];

const scan = (over: Partial<Compared>): Compared => ({
  status: "succeeded",
  branchId: null,
  summary: {
    total: 0,
    new: 0,
    carried: 0,
    needsValidation: 0,
    recheck: null,
    severity: { critical: 0, high: 0, medium: 0, low: 0, informational: 0 },
  },
  ...over,
});

describe("a fix check on the Scan page", () => {
  it.each([
    ["a fix check that succeeded", { fixCheckOf: "scan-1" }, true],
    ["a fix check still running", { fixCheckOf: "scan-1", status: "running" as const, summary: null }, false],
    ["another one-off Scan", {}, false],
    ["a verify-only fix check, which has no summary", { fixCheckOf: "scan-1", verifyOnly: true, summary: null }, true],
  ])("has a comparison to read for %s", (_name, over, expected) => {
    expect(hasScanComparison(scan(over))).toBe(expected);
  });

  it("says a finished verify-only fix check did not look for new problems", () => {
    expect(scanNoSummaryText("succeeded", true)).toBe("Fix check: did not look for new problems");
  });

  it("sorts each old problem into found again, not found or not re-checked, and counts them", () => {
    const view = scanFixCheckView({
      firstScanId: FIRST,
      foundAgain: [],
      notFound: [problem("a"), problem("b")],
      notRechecked: [problem("c")],
    });
    expect(view.counts).toBe("2 not found, 1 not re-checked");
    expect(view.groups.map((group) => [group.title, group.entries.map((entry) => entry.fingerprint)])).toEqual([
      ["Not found", ["a", "b"]],
      ["Not re-checked", ["c"]],
    ]);
  });

  it("never says an old problem is fixed or verified", () => {
    const view = scanFixCheckView({
      firstScanId: FIRST,
      foundAgain: [problem("a")],
      notFound: [problem("b")],
      notRechecked: [problem("c")],
    });
    expect(view.groups.map((group) => group.title)).toEqual(["Found again", "Not found", "Not re-checked"]);
    expect(view.groups[1]?.note).toBe("Elise looked again and did not find it. Elise still lists it as open.");
    expect(JSON.stringify(view)).not.toMatch(/fixed|verified/i);
  });

  it("says Scans disagree, not found, when both Scans read one commit", () => {
    const view = scanFixCheckView(
      { firstScanId: FIRST, foundAgain: [], notFound: [problem("a")], notRechecked: [] },
      true,
    );
    expect(view.counts).toBe("1 where Scans disagree");
    expect(view.groups.map((group) => [group.title, group.note])).toEqual([
      [
        "Scans disagree",
        "The first Scan of this commit reported these and this one did not find them. Elise still lists each as open until a person decides it.",
      ],
    ]);
  });

  it("says there was nothing to look for when the first Scan's Branch had no open problems", () => {
    const view = scanFixCheckView({ firstScanId: FIRST, foundAgain: [], notFound: [], notRechecked: [] });
    expect(view.counts).toBe("no open problems to look for");
  });
});
