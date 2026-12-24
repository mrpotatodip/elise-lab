import { describe, expect, it } from "vitest";
import type { Runner } from "#/modules/runner/schemas";
import { runnerStartProblem } from "#/modules/runner/utils";
import { scanStartOf } from "#/modules/scan/utils";
import { refreshHint } from "#/modules/shell/utils";

const NOW = Date.parse("2026-12-25T10:00:00Z");
const RUNNING = "2026-12-25T10:00:00Z";
const STOPPED = "2026-12-20T10:00:00Z";

const runner = (name: string, mine: boolean, lastSeenAt: string, state: Runner["state"] = "connected"): Runner => ({
  id: "0f5bd4ac-31c4-4b0a-9f0e-0a6d3f7f1a01",
  name,
  mine,
  lastSeenAt,
  state,
  createdAt: "2026-12-01T00:00:00Z",
  expiresAt: null,
  pairedAt: "2026-12-01T00:00:00Z",
});

describe("the warning on New scan", () => {
  it.each([
    [
      "one of my Runners is running",
      [runner("Old laptop", true, STOPPED), runner("Mac mini", true, RUNNING)],
      "no warning",
    ],
    ["my only Runner stopped", [runner("Mac mini", true, STOPPED)], "Mac mini is not running"],
    [
      "all of my Runners stopped",
      [runner("A", true, STOPPED), runner("B", true, STOPPED)],
      "None of your Runners is running",
    ],
    ["only a teammate's Runner is running", [runner("Build box", false, RUNNING)], "You have no Runner connected"],
    ["my Runner still waits for its code", [runner("New", true, RUNNING, "waiting")], "You have no Runner connected"],
  ])("when %s", (_name, runners, problem) => {
    expect(runnerStartProblem(runners, NOW) ?? "no warning").toContain(problem);
  });
});

describe("the code New scan starts with", () => {
  it("is the repository and branch of the page", () => {
    const start = scanStartOf({ url: "https://github.com/acme/app", isArchive: false, repoId: "r1", branch: "main" });

    expect(start).toEqual({ repo: "https://github.com/acme/app", startBranch: "main" });
  });

  it("is the upload app, with no branch, on the page of a zip", () => {
    const start = scanStartOf({ url: "Billing Audit", isArchive: true, repoId: "r1", branch: "main" });

    expect(start).toEqual({ repo: "Billing Audit", provider: "upload", repoId: "r1" });
  });
});

describe("the hint on Refresh", () => {
  it.each([
    [null, "Refresh this page"],
    [NOW - 20_000, "Refresh. Updated just now"],
    [NOW - 125_000, "Refresh. Updated 2 min ago"],
    [NOW - 3 * 3_600_000, "Refresh. Updated 3 h ago"],
  ])("for data read at %s says %s", (updatedAt, hint) => {
    expect(refreshHint(updatedAt, NOW)).toBe(hint);
  });
});
