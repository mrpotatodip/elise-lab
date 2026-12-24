import { describe, expect, it } from "vitest";
import { repoLastScan } from "#/modules/repo/utils/repo-last-scan";

const repo = {
  defaultBranch: "main",
  branchNames: ["main", "feat/a"],
  lastScanStatus: "failed",
  lastScanAt: "2026-12-22T00:00:00Z",
} as const;

describe("repoLastScan", () => {
  it.each([
    [
      "the default branch's scan, not a newer one of another branch",
      { ...repo, defaultBranchScan: { status: "succeeded" as const, createdAt: "2026-12-17T00:00:00Z" } },
      { status: "succeeded", at: "2026-12-17T00:00:00Z", anyBranch: false },
    ],
    [
      "that it is any branch's when the engine names no default branch scan",
      repo,
      { status: "failed", at: repo.lastScanAt, anyBranch: true },
    ],
    [
      "nothing extra when there is one branch",
      { ...repo, branchNames: ["main"] },
      { status: "failed", at: repo.lastScanAt, anyBranch: false },
    ],
  ])("gives %s", (_case, input, expected) => {
    expect(repoLastScan({ ...input, branchNames: [...input.branchNames] })).toEqual(expected);
  });
});
