import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { reportEvent } from "#/lib/reload-rules";
import { repoReadKeys } from "#/lib/repo-reads";
import { findingCommentKeys } from "#/modules/finding-comment/hooks/finding-comment-queries";
import { scanKeys } from "#/modules/scan/hooks/scan-queries";

const REPO_A = "repo-a";
const REPO_B = "repo-b";

const sampleReads = {
  repoList: repoReadKeys.list(),
  detailA: repoReadKeys.detail(REPO_A),
  findingsA: [...repoReadKeys.detail(REPO_A), "findings", { branch: "main" }],
  detailB: repoReadKeys.detail(REPO_B),
  threadA: findingCommentKeys.thread("o/a", "fp-1"),
  threadOther: findingCommentKeys.thread("o/a", "fp-2"),
  verdictA: scanKeys.verdict(REPO_A, "abc"),
  verdictA2: scanKeys.verdict(REPO_A, "def"),
  verdictB: scanKeys.verdict(REPO_B, "abc"),
  overview: scanKeys.overview(),
  scanList: scanKeys.list(),
  files: ["files", "list", {}],
  usage: ["usage", "month"],
  credit: ["credit", "balance"],
  plan: ["plan", "details"],
  hintsA: ["signals", "repo", "o/a"],
  signalSettings: ["signals", "settings"],
  team: ["team", "members"],
} as const;

function seeded() {
  const client = new QueryClient();
  for (const key of Object.values(sampleReads)) client.setQueryData(key, "data");
  return client;
}

describe("Decision saved", () => {
  it("makes old what the Decision changed, and leaves the rest fresh", () => {
    const client = seeded();
    reportEvent(client, { type: "decision-saved", repoId: REPO_A, repo: "o/a", fingerprints: ["fp-1"] });

    const old = Object.entries(sampleReads)
      .filter(([, key]) => client.getQueryState(key)?.isInvalidated === true)
      .map(([name]) => name)
      .toSorted();
    expect(old).toEqual(
      ["repoList", "detailA", "findingsA", "threadA", "verdictA", "verdictA2", "overview", "files"].toSorted(),
    );
  });
});

describe("Scan changed", () => {
  const scanReads = [
    "repoList",
    "overview",
    "scanList",
    "files",
    "usage",
    "credit",
    "plan",
    "hintsA",
    "detailA",
    "findingsA",
    "verdictA",
    "verdictA2",
    "verdictB",
  ];
  const oldReads = (client: QueryClient) =>
    Object.entries(sampleReads)
      .filter(([, key]) => client.getQueryState(key)?.isInvalidated === true)
      .map(([name]) => name)
      .toSorted();

  it("keeps another Repo's details fresh when the Repo is known", () => {
    const client = seeded();
    reportEvent(client, { type: "scan-changed", repoId: REPO_A });

    expect(oldReads(client)).toEqual([...scanReads].toSorted());
  });

  it("makes every Repo's details old when the Repo is unknown", () => {
    const client = seeded();
    reportEvent(client, { type: "scan-changed" });

    expect(oldReads(client)).toEqual([...scanReads, "detailB"].toSorted());
  });
});

const otherReads = {
  projects: ["projects", "list"],
  repoList: repoReadKeys.list(),
  detailA: repoReadKeys.detail(REPO_A),
  removed: ["repos", "removed"],
  scanList: scanKeys.list(),
  overview: scanKeys.overview(),
  files: ["files", "list", {}],
  uploadApps: ["upload", "apps"],
  zipsA: ["upload", "archives", REPO_A],
  zipsB: ["upload", "archives", REPO_B],
  hints: ["signals", "repo", "o/a"],
  signalSettings: ["signals", "settings"],
  members: ["team", "members"],
  runners: ["runners", "list"],
  usage: ["usage", "month"],
} as const;

function oldAfter(event: Parameters<typeof reportEvent>[1]) {
  const client = new QueryClient();
  for (const key of Object.values(otherReads)) client.setQueryData(key, "data");
  reportEvent(client, event);
  return Object.entries(otherReads)
    .filter(([, key]) => client.getQueryState(key)?.isInvalidated === true)
    .map(([name]) => name)
    .toSorted();
}

describe("Repo or upload app changed", () => {
  it.each(["repo-added", "repo-removed", "repo-restored", "upload-app-created"] as const)(
    "%s makes old Scan and Repo reads, Projects, Files and upload apps",
    (type) => {
      expect(oldAfter({ type })).toEqual(
        [
          "projects",
          "repoList",
          "detailA",
          "removed",
          "scanList",
          "overview",
          "files",
          "uploadApps",
          "zipsA",
          "zipsB",
        ].toSorted(),
      );
    },
  );
});

describe("Project changed", () => {
  it("makes old Projects and Repo reads only", () => {
    expect(oldAfter({ type: "project-changed" })).toEqual(["projects", "repoList", "detailA", "removed"].toSorted());
  });
});

describe("Zip added or removed", () => {
  it("makes old that app's zips only", () => {
    expect(oldAfter({ type: "zip-changed", appId: REPO_A })).toEqual(["zipsA"]);
  });
});

describe("Hint dismissed", () => {
  it("makes old hints only", () => {
    expect(oldAfter({ type: "hint-dismissed" })).toEqual(["hints"]);
  });
});
