import { describe, expect, it } from "vitest";
import { verdictBranchGap } from "#/modules/scan/utils/verdict-branch-gap";

const BRANCH = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const finding = (fingerprint: string) => ({ fingerprint });
const set = (...items: string[]) => new Set(items);
const scan = (scanId: string, branchId: string | null, fixCheckOf: string | null = null) => ({
  scanId,
  branchId,
  fixCheckOf,
});

const run = (
  open: string[],
  branchAll: string[],
  branchOpen: string[],
  scans = [scan("s1", BRANCH), scan("s2", null)],
  ids = ["s1", "s2"],
) =>
  verdictBranchGap({
    // SAFETY: the function reads only fingerprints and scan ids.
    verdict: { open: open.map(finding), accepted: [], dismissed: [], scans: { ids } } as never,
    branchId: BRANCH,
    branch: { all: set(...branchAll), open: set(...branchOpen) },
    scans,
  });

describe("how the commit and the branch differ", () => {
  it.each([
    ["only one-off findings", ["a", "b", "x"], ["a", "b"], ["a", "b"], 0, 1],
    ["only older branch findings", ["a"], ["a", "old"], ["a", "old"], 1, 0],
    ["one of each", ["a", "x"], ["a", "old"], ["a", "old"], 1, 1],
    ["neither", ["a"], ["a"], ["a"], 0, 0],
    ["a branch finding decided by a person is not one-off", ["a", "d"], ["a", "d"], ["a"], 0, 0],
  ])("%s", (_case, open, branchAll, branchOpen, older, oneOff) => {
    expect(run(open, branchAll, branchOpen)).toMatchObject({ older, oneOff });
  });

  it("names the one-off scans it counts", () => {
    expect(run(["x"], [], [])).toEqual({ older: 0, oneOff: 1, oneOffScanIds: ["s2"] });
  });

  it.each([
    ["a counted scan of another branch", [scan("s1", OTHER), scan("s2", null)]],
    ["a counted scan missing from the scan list", [scan("s1", BRANCH)]],
    ["no one-off scan among the counted ones", [scan("s1", BRANCH), scan("s2", BRANCH)]],
    ["a fix check is not a one-off scan that counts", [scan("s1", BRANCH), scan("s2", null, "s1")]],
  ])("does not call findings one-off with %s", (_case, scans) => {
    expect(run(["x"], [], [], scans)).toEqual({ older: 0, oneOff: null, oneOffScanIds: [] });
  });

  it("says nothing while the branch's findings are not all loaded", () => {
    expect(
      verdictBranchGap({
        // SAFETY: the function reads only fingerprints and scan ids.
        verdict: { open: [finding("x")], accepted: [], dismissed: [], scans: { ids: [] } } as never,
        branchId: BRANCH,
        branch: null,
        scans: [],
      }),
    ).toBeNull();
  });
});
