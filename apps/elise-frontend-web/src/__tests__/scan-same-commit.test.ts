import { describe, expect, it } from "vitest";
import { repoMissedCopy } from "#/modules/repo/utils/repo-missed-copy";
import type { DiffEntry, ScanDiff } from "#/modules/scan/schemas";
import { scanAddedLabel, scanDiffView } from "#/modules/scan/utils/scan-comparison";

const problem = (fingerprint: string): DiffEntry => ({
  fingerprint,
  status: "confirmed",
  severity: "high",
  title: `Problem ${fingerprint}`,
  class: "injection",
  file: "src/db.ts",
  line: 3,
});

const diff = (sameCommit: boolean): ScanDiff => ({
  scanId: "scan-2",
  previousScanId: "scan-1",
  sameCommit,
  new: [problem("a")],
  stillOpen: [],
  regressed: [],
  fixed: [problem("b")],
  notRechecked: [],
});

describe("two Scans of one commit", () => {
  it.each([
    [
      true,
      "How this scan differs from the previous one",
      "found for the first time",
      "1 found for the first time, 1 where the scans disagree.",
      ["Found for the first time", "Scans disagree"],
    ],
    [
      false,
      "What changed since the previous scan",
      "new",
      "1 new, 1 checked and not found.",
      ["New in this scan", "Checked, not found"],
    ],
  ])("is named for what it is when the same commit was read is %s", (sameCommit, title, added, summary, groups) => {
    const view = scanDiffView(diff(sameCommit), true);

    expect([view.title, view.added, view.summary]).toEqual([title, added, summary]);
    expect(view.groups.map((group) => group.title)).toEqual(groups);
  });

  it.each([
    ["an earlier Scan read the same commit", "abc", "2026-12-01T00:00:00Z", "2 found for the first time"],
    ["the earlier Scan read another commit", "def", "2026-12-01T00:00:00Z", "2 new"],
    ["the only other Scan of the commit is later", "abc", "2026-12-03T00:00:00Z", "2 new"],
  ])("counts a listed Scan's Findings when %s", (_name, commitSha, createdAt, label) => {
    const listed = {
      scanId: "scan-2",
      status: "succeeded" as const,
      commitSha: "abc",
      createdAt: "2026-12-02T00:00:00Z",
    };
    const other = { scanId: "scan-1", status: "succeeded" as const, commitSha, createdAt };

    expect(scanAddedLabel(listed, [listed, other], 2)).toBe(label);
  });

  it.each([
    [true, "Scans disagree", "Scans of this commit disagree: the latest full scan checked and did not find it"],
    [false, "Not in the latest full scan", "Checked, not found in the latest full scan"],
  ])("names a finding the latest full scan did not find, disagreeing %s", (scansDisagree, row, lead) => {
    expect(repoMissedCopy({ checkedNotFound: true, scansDisagree })).toEqual({ row, lead });
  });
});
