import { describe, expect, it } from "vitest";
import { scanReportedLabel } from "#/modules/scan/utils/scan-commit-totals";

const totals = (unfinished: number) => ({ findings: 2, scans: 3, unfinished, reportedBy: { a: 1, b: 3 } });

describe("how many Scans of a commit reported a finding", () => {
  it.each([
    ["all finished", 0, "a", "Reported by 1 of 3 Scans"],
    ["one did not finish", 1, "b", "Reported by 3 of 3 Scans. 1 did not finish its coverage."],
    ["two did not finish", 2, "a", "Reported by 1 of 3 Scans. 2 did not finish their coverage."],
    ["a finding with no count", 0, "c", null],
  ])("says it when %s", (_case, unfinished, fingerprint, label) => {
    expect(scanReportedLabel(totals(unfinished), fingerprint)).toBe(label);
  });
});
