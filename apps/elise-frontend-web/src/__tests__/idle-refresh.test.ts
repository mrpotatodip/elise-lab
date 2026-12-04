import { environmentManager, focusManager, QueryObserver, type QueryKey } from "@tanstack/react-query";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "#/lib/query-client";
import { reposQuery } from "#/modules/repo/hooks/repo-queries";
import { overviewQuery, scansQuery } from "#/modules/scan/hooks/scan-queries";
import { usageQuery } from "#/modules/usage/hooks/usage-queries";

const TEN_MINUTES = 10 * 60_000;

const overview = (running: number) => ({ byState: { queued: 0, running, succeeded: 1, failed: 0 } });
const scans = (status: string) => ({ scans: [{ status }] });
const usage = (reservedUsd: number) => ({ reservedUsd });

const readsOf = async <O extends { queryKey: QueryKey }, T>(options: O, data: T, then: () => Promise<void>) => {
  const client = createQueryClient();
  client.mount();
  const queryFn = vi.fn<() => Promise<T>>(async () => data);
  // SAFETY: the options come from a query factory; only its read is replaced.
  const observer = new QueryObserver(client, { ...options, queryFn } as never);
  const stop = observer.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  await then();
  stop();
  client.unmount();
  return queryFn.mock.calls.length;
};

const tenMinutesPass = async () => void (await vi.advanceTimersByTimeAsync(TEN_MINUTES));

const returnToTab = async () => {
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await vi.advanceTimersByTimeAsync(0);
};

describe("an open Overview or Usage page", () => {
  beforeAll(() => {
    environmentManager.setIsServer(() => false);
    vi.useFakeTimers();
  });
  afterAll(() => {
    environmentManager.setIsServer(() => true);
    focusManager.setFocused(undefined);
    vi.useRealTimers();
  });

  it.each([
    ["the overview", overviewQuery(), overview(0)],
    ["the scan list", scansQuery(), scans("succeeded")],
    ["the repos", reposQuery(), { repos: [] }],
    ["the usage", usageQuery(), usage(0)],
  ])("does not read %s by timer while no Scan runs", async (_name, options, data) => {
    expect(await readsOf(options, data, tenMinutesPass)).toBe(1);
  });

  it.each([
    ["the overview", overviewQuery(), overview(1), 21],
    ["the scan list", scansQuery(), scans("running"), 121],
    ["the usage", usageQuery(), usage(2), 21],
  ])("keeps reading %s while a Scan runs", async (_name, options, data, reads) => {
    expect(await readsOf(options, data, tenMinutesPass)).toBe(reads);
  });

  it.each([
    ["the overview", overviewQuery(), overview(0)],
    ["the scan list", scansQuery(), scans("succeeded")],
    ["the repos", reposQuery(), { repos: [] }],
    ["the usage", usageQuery(), usage(0)],
  ])("reads %s again when the person returns to the tab", async (_name, options, data) => {
    expect(await readsOf(options, data, returnToTab)).toBe(2);
  });
});
