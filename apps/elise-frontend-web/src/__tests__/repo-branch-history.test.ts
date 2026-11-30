import { describe, expect, it } from "vitest";
import { repoBranchHistory } from "#/modules/repo/utils/repo-branch-history";

const main = { id: "b1", name: "main", isDefault: true };
const read = { branchId: "b1", commitSha: "aaa", ref: "main" };

describe("repoBranchHistory", () => {
  it.each([
    ["a scan that failed before it cloned", { branchId: null, commitSha: null, ref: "main" }, true],
    ["a failed scan of another ref", { branchId: null, commitSha: null, ref: "dev" }, false],
    ["a pasted commit this branch scanned", { branchId: null, commitSha: "aaa", ref: "aaa" }, true],
    ["a pasted commit it never scanned", { branchId: null, commitSha: "bbb", ref: "bbb" }, false],
    ["another branch's scan", { branchId: "b2", commitSha: "aaa", ref: "dev" }, false],
  ])("decides whether %s is listed", (_name, scan, listed) => {
    expect(repoBranchHistory([read, scan], main).includes(scan)).toBe(listed);
  });
});
