import { environmentManager, QueryObserver } from "@tanstack/react-query";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EngineFailure } from "#/lib/engine-failure";
import { createQueryClient } from "#/lib/query-client";

const failingRead = (failure: EngineFailure) => vi.fn<() => Promise<string>>().mockRejectedValue(failure);
const unreachable = new EngineFailure("EngineUnreachable", "No connection");
const notSignedIn = new EngineFailure("NotSignedIn", "Not signed in");

describe("which reads run again", () => {
  beforeAll(() => {
    environmentManager.setIsServer(() => false);
    vi.useFakeTimers();
  });
  afterAll(() => {
    environmentManager.setIsServer(() => true);
    vi.useRealTimers();
  });

  it.each([
    ["an unreachable engine", unreachable, 4],
    ["nobody signed in", notSignedIn, 1],
  ])("a screen's read with %s", async (_name, failure, calls) => {
    const queryFn = failingRead(failure);
    const observer = new QueryObserver(createQueryClient(), { queryKey: ["screen"], queryFn });
    const stop = observer.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(60_000);
    stop();
    expect(queryFn).toHaveBeenCalledTimes(calls);
  });

  it("a page loader's read runs once", async () => {
    const queryFn = failingRead(unreachable);
    await expect(createQueryClient().query({ queryKey: ["loader"], queryFn })).rejects.toBe(unreachable);
    expect(queryFn).toHaveBeenCalledTimes(1);
  });
});
