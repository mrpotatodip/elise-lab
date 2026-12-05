import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { reportEvent } from "#/lib/reload-rules";

const REPO_A = "repo-a";
const REPO_B = "repo-b";

const sampleReads = {
  repoList: ["repos", "list"],
  detailA: ["repos", "detail", REPO_A],
  findingsA: ["repos", "detail", REPO_A, "findings", { branch: "main" }],
  detailB: ["repos", "detail", REPO_B],
  threadA: ["finding-comments", "thread", "o/a", "fp-1"],
  threadOther: ["finding-comments", "thread", "o/a", "fp-2"],
  verdictA: ["scans", "verdict", REPO_A, "abc"],
  verdictA2: ["scans", "verdict", REPO_A, "def"],
  verdictB: ["scans", "verdict", REPO_B, "abc"],
  overview: ["scans", "overview"],
  scanList: ["scans", "list"],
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
    reportEvent(client, { type: "decision-saved", repoId: REPO_A, repo: "o/a", fingerprint: "fp-1" });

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
