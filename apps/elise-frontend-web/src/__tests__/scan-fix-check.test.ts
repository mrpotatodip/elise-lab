import { describe, expect, it } from "vitest";
import type { DiffEntry } from "#/modules/scan/schemas";
import { hasScanComparison } from "#/modules/scan/utils/scan-comparison";
import {
  scanFindingsPanel,
  scanFirstLead,
  scanFixCheckView,
  scanReviewKind,
  scanShowsCoverage,
} from "#/modules/scan/utils/scan-fix-check";
import { scanNoSummaryText } from "#/modules/scan/utils/scan-format";
import { scanPartialNote } from "#/modules/scan/utils/scan-profile-note";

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

  it.each([
    ["an earlier fix check, as before", false, "Looks again at Scan", true],
    ["a verify-only fix check", true, "Fix check of Scan", false],
  ])("words %s", (_name, verifyOnly, lead, coverage) => {
    expect({ lead: scanFirstLead(verifyOnly), coverage: scanShowsCoverage({ skill: "full", verifyOnly }) }).toEqual({
      lead,
      coverage,
    });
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

  it("shows a verify-only fix check's three answers, each with its evidence or reason", () => {
    const view = scanFixCheckView({
      firstScanId: FIRST,
      foundAgain: [problem("b")],
      notFound: [problem("a")],
      notRechecked: [problem("c")],
      answers: [
        { ...problem("a"), answer: "fix_seen", fix: { file: "src/auth.ts", line: 12 } },
        { ...problem("b"), answer: "still_there", reason: "the query still joins strings" },
        { ...problem("c"), answer: "cant_tell", reason: "not reached" },
      ],
    });
    expect(view.counts).toBe("1 fix seen, 1 still there, 1 can't tell");
    expect(
      view.groups.map((group) => [group.title, group.entries.map((entry) => [entry.fingerprint, entry.evidence])]),
    ).toEqual([
      ["Still there", [["b", "the query still joins strings"]]],
      ["Can't tell", [["c", "not reached"]]],
      ["Fix seen", [["a", "Stopped by the code at src/auth.ts:12"]]],
    ]);
  });

  it("says there was nothing to check when a verify-only fix check was given no open problems", () => {
    const view = scanFixCheckView({ firstScanId: FIRST, foundAgain: [], notFound: [], notRechecked: [], answers: [] });
    expect(view.counts).toBe("no open problems to check");
  });

  it.each([
    ["a verify-only fix check that succeeded", { verifyOnly: true, fixCheckOf: "scan-1" }, null],
    ["a fix check still queued", { fixCheckOf: "scan-1", status: "queued" as const }, null],
    ["an earlier fix check", { fixCheckOf: "scan-1" }, "report"],
    ["an ordinary Scan still running", { status: "running" as const, summary: null }, "live"],
  ])("lists Findings as expected for %s", (_name, over, expected) => {
    expect(scanFindingsPanel({ ...scan(over), files: ["REPORT.md", "findings.json"] })).toBe(expected);
  });

  it("says a partial verify-only fix check left problems unchecked, not that its Findings are kept", () => {
    const note = scanPartialNote({ partial: true, verifyOnly: true });
    expect(note?.title).toBe("This fix check is partial.");
    expect(note?.detail).toContain("Can't tell");
    expect(note?.detail).not.toMatch(/finding|full/i);
  });

  it.each([
    [{ skill: "full" as const, verifyOnly: true }, "Fix check"],
    [{ skill: "full" as const, verifyOnly: false }, "Full audit"],
    [{ skill: "full" as const, kind: "full" as const }, "Full audit"],
    [{ skill: "full" as const, kind: "diff" as const }, "Diff Scan"],
  ])("names the kind of review of %o", (over, expected) => {
    expect(scanReviewKind(over)).toBe(expected);
  });

  it("says there was nothing to look for when the first Scan's Branch had no open problems", () => {
    const view = scanFixCheckView({ firstScanId: FIRST, foundAgain: [], notFound: [], notRechecked: [] });
    expect(view.counts).toBe("no open problems to look for");
  });
});
