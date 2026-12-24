import { describe, expect, it } from "vitest";
import type { Runner } from "#/modules/runner/schemas";
import type { SourceRepoCheck } from "#/modules/source-app/schemas";
import {
  isOthersCheck,
  sourceChecksSummary,
  sourceInstallName,
  sourcePullResult,
  sourcePullUrl,
  startingRunnerId,
} from "#/modules/source-app/utils";

const NOW = Date.parse("2026-12-25T10:00:00Z");
const MINE = "0f5bd4ac-31c4-4b0a-9f0e-0a6d3f7f1a01";
const MINE_STOPPED = "0f5bd4ac-31c4-4b0a-9f0e-0a6d3f7f1a02";
const TEAMMATE = "0f5bd4ac-31c4-4b0a-9f0e-0a6d3f7f1a03";

const runner = (id: string, name: string, mine: boolean, lastSeenAt: string): Runner => ({
  id,
  name,
  mine,
  lastSeenAt,
  state: "connected",
  createdAt: "2026-12-01T00:00:00Z",
  expiresAt: null,
  pairedAt: "2026-12-01T00:00:00Z",
});

const RUNNERS = [
  runner(TEAMMATE, "Build box", false, "2026-12-25T10:00:00Z"),
  runner(MINE_STOPPED, "Old laptop", true, "2026-12-01T00:00:00Z"),
  runner(MINE, "Mac mini", true, "2026-12-25T10:00:00Z"),
];

const checkOn = (runnerId: string, enabled = true): SourceRepoCheck => ({
  id: "0f5bd4ac-31c4-4b0a-9f0e-0a6d3f7f1b01",
  installId: "inst",
  repo: "acme/widgets",
  runnerId,
  budgetCapUsd: 24,
  enabled,
});

describe("the Runner a check form starts with", () => {
  it.each([
    ["my Runner that is running, for a new check", null, MINE],
    ["the check's own Runner, also while it is stopped", checkOn(MINE_STOPPED), MINE_STOPPED],
    ["my Runner, when the check that is off ran on a teammate's", checkOn(TEAMMATE, false), MINE],
  ])("is %s", (_name, check, id) => {
    expect(startingRunnerId(check, RUNNERS, NOW)).toBe(id);
  });

  it("is empty when I have no Runner, and never a teammate's", () => {
    expect(startingRunnerId(null, [RUNNERS[0]], NOW)).toBe("");
  });

  it.each([
    ["a teammate's Runner", checkOn(TEAMMATE), true],
    ["my own Runner", checkOn(MINE), false],
    ["a teammate's Runner, but turned off", checkOn(TEAMMATE, false), false],
    ["a Runner that is not in the list", checkOn("0f5bd4ac-31c4-4b0a-9f0e-0a6d3f7f1a09"), true],
  ])("cannot be changed by me for a check on %s: %#", (_name, check, others) => {
    expect(isOthersCheck(check, RUNNERS)).toBe(others);
  });
});

describe("the state of the checks on the Integrations page", () => {
  it.each([
    ["nothing is checked", [null, checkOn(MINE, false)], { variant: "warning", label: "No check on" }],
    [
      "a check is on and its Runner is running",
      [checkOn(MINE), null],
      { variant: "success", label: "On for 1 repository", detail: "Runs on Mac mini." },
    ],
    [
      "a check's Runner has stopped",
      [checkOn(MINE), checkOn(MINE_STOPPED)],
      {
        variant: "warning",
        label: "On for 2 repositories",
        detail: expect.stringContaining("Old laptop is not running"),
      },
    ],
  ])("when %s", (_name, checks, summary) => {
    const repos = checks.map((check, index) => ({ repo: `acme/repo-${index}`, check }));

    expect(sourceChecksSummary(repos, RUNNERS, NOW)).toMatchObject(summary);
  });
});

describe("the result on the pull request page", () => {
  const scan = { scanId: "s", status: "succeeded", text: "The Scan finished." } as const;

  it.each([
    [
      "says Failed for a finished Scan that found too much",
      { scan, result: { state: "failure", text: "1 critical" } },
      { label: "Failed", text: "1 critical" },
    ],
    [
      "says Passed only when the engine says so",
      { scan, result: { state: "success", text: "Nothing" } },
      { label: "Passed", text: "Nothing" },
    ],
    [
      "does not call a finished Scan a pass with an engine that sends no result",
      { scan },
      { label: "Scan finished", variant: "neutral", text: scan.text },
    ],
    [
      "says that the newest commit has no answer",
      { scan, result: null },
      { label: "Scan finished", text: expect.stringContaining("newest commit") },
    ],
  ] as const)("%s", (_name, pull, shown) => {
    expect(sourcePullResult(pull)).toMatchObject(shown);
  });

  it("is empty before the first Scan", () => {
    expect(sourcePullResult({ scan: null, result: null })).toBeNull();
  });
});

describe("names and links for TanStack Source", () => {
  it("names an install by the owner of its repositories, or by a short id", () => {
    expect([
      sourceInstallName("793f37ea-7c2c", [{ repo: "acme/widgets" }]),
      sourceInstallName("793f37ea-7c2c", []),
    ]).toEqual(["acme", "Install 793f37ea"]);
  });

  it("links to the pull request on Source", () => {
    expect(sourcePullUrl("acme/widgets", 7)).toBe("https://source.tanstack.com/@acme/widgets/pull/7");
  });
});
