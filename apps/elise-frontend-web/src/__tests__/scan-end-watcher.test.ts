import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SCAN_QUERY_ROOT } from "#/lib/query-roots";
import { watchScanEnds } from "#/lib/scan-end-watcher";

const VERDICT = ["scans", "verdict", "repo-a", "abc"] as const;
const DETAIL = ["scans", "detail", "scan-1"] as const;
const LIST = ["scans", "list"] as const;
const REPO_DETAIL = ["repos", "detail", "repo-a"] as const;

const scan = (status: string) => ({ scanId: "scan-1", repoId: "repo-a", status });

let stop = () => {};
afterEach(() => stop());

function watched() {
  const client = new QueryClient();
  stop = watchScanEnds(client);
  client.setQueryData(VERDICT, "verdict");
  return client;
}

const verdictIsOld = (client: QueryClient) => client.getQueryState(VERDICT)?.isInvalidated === true;

function countReports(client: QueryClient) {
  const invalidate = vi.spyOn(client, "invalidateQueries");
  return () => invalidate.mock.calls.filter(([filters]) => filters?.queryKey === SCAN_QUERY_ROOT).length;
}

describe("Scan ended", () => {
  it.each(["succeeded", "failed", "stopped"])("a running Scan that becomes %s reloads the reads", (ended) => {
    const client = watched();
    client.setQueryData(DETAIL, scan("running"));
    expect(verdictIsOld(client)).toBe(false);

    client.setQueryData(DETAIL, scan(ended));
    expect(verdictIsOld(client)).toBe(true);
  });

  it("a queued Scan that ends counts the same", () => {
    const client = watched();
    client.setQueryData(LIST, { scans: [scan("queued")] });
    client.setQueryData(LIST, { scans: [scan("failed")] });
    expect(verdictIsOld(client)).toBe(true);
  });

  it("the Repo page's history is watched too", () => {
    const client = watched();
    client.setQueryData(REPO_DETAIL, { history: [scan("running")] });
    client.setQueryData(REPO_DETAIL, { history: [scan("succeeded")] });
    expect(verdictIsOld(client)).toBe(true);
  });

  it("reports once when later polls show the same ended status, on any page", () => {
    const client = watched();
    client.setQueryData(DETAIL, scan("running"));
    client.setQueryData(DETAIL, scan("succeeded"));
    client.setQueryData(VERDICT, "reloaded");

    client.setQueryData(DETAIL, scan("succeeded"));
    client.setQueryData(LIST, { scans: [scan("succeeded")] });
    expect(verdictIsOld(client)).toBe(false);
  });

  it("a running Scan already in the cache (hydrated) that then ends reports once", () => {
    const client = new QueryClient();
    client.setQueryData(DETAIL, scan("running"));
    client.setQueryData(VERDICT, "verdict");
    stop = watchScanEnds(client);
    expect(verdictIsOld(client)).toBe(false);

    client.setQueryData(DETAIL, scan("succeeded"));
    expect(verdictIsOld(client)).toBe(true);
  });

  it("reports nothing for a Scan first seen already ended", () => {
    const client = watched();
    client.setQueryData(DETAIL, scan("succeeded"));
    client.setQueryData(LIST, { scans: [scan("failed")] });
    expect(verdictIsOld(client)).toBe(false);
  });

  it("reports one ending once while another cached read still says running", () => {
    const client = watched();
    const reports = countReports(client);
    client.setQueryData(LIST, { scans: [scan("running")] });
    client.setQueryData(DETAIL, scan("running"));
    client.setQueryData(DETAIL, scan("succeeded"));
    expect(reports()).toBe(1);

    client.setQueryData(DETAIL, scan("succeeded"));
    client.setQueryData(LIST, { scans: [scan("running")] });
    client.setQueryData(DETAIL, scan("succeeded"));
    expect(reports()).toBe(1);
  });

  it("reports nothing for a Scan first seen already ended, even when an older read says running", () => {
    const client = watched();
    const reports = countReports(client);
    client.setQueryData(DETAIL, scan("succeeded"));
    client.setQueryData(LIST, { scans: [scan("running")] });
    client.setQueryData(DETAIL, scan("succeeded"));
    expect(reports()).toBe(0);
  });

  it("reports nothing while a Scan keeps running", () => {
    const client = watched();
    client.setQueryData(DETAIL, scan("queued"));
    client.setQueryData(DETAIL, scan("running"));
    expect(verdictIsOld(client)).toBe(false);
  });
});
