import { afterEach, describe, expect, it, vi } from "vitest";
import { ScanListSchema } from "@repo/contracts/elise";
import { ENGINE_UPLOAD_TIMEOUT_MS, engineFetch, engineJson } from "#/lib/engine-client";
import { EngineFailure } from "#/lib/engine-failure";

const answer = (body: string, status = 200) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, { status })),
  );

const timeLimit = () => {
  const limit = new AbortController();
  const asked = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
  const runOut = () => {
    const reason = new DOMException("The operation timed out.", "TimeoutError");
    limit.abort(reason);
    return reason;
  };
  return { asked, signal: limit.signal, runOut };
};

const neverAnswers = (runOut: () => DOMException) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw runOut();
    }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("engineFetch", () => {
  it("sends the session token and account id", async () => {
    answer(JSON.stringify({ data: null, error: null }));
    await engineFetch("/scans", {}, { token: "t", accountId: "a" });
    const [url, init] = vi.mocked(fetch).mock.calls[0]!;
    const headers = new Headers(init?.headers);
    expect(url).toBe("http://engine.test/scans");
    expect(headers.get("authorization")).toBe("Bearer t");
    expect(headers.get("x-account-id")).toBe("a");
  });

  it("throws a refusal in the form whose code reaches the browser", async () => {
    answer(JSON.stringify({ data: null, error: { code: "FREE_REPO_LIMIT", message: "Free holds 1" } }), 409);
    await expect(engineFetch("/repos")).rejects.toBeInstanceOf(EngineFailure);
    await expect(engineFetch("/repos")).rejects.toMatchObject({
      kind: "EngineRefused",
      status: 409,
      code: "FREE_REPO_LIMIT",
    });
  });

  it("replaces the engine's generic text on an outside-service failure", async () => {
    answer(
      JSON.stringify({ data: null, error: { code: "EXTERNAL_SERVICE_ERROR", message: "Internal server error" } }),
      502,
    );
    await expect(engineFetch("/usage/plan/checkout")).rejects.toMatchObject({
      status: 502,
      code: "EXTERNAL_SERVICE_ERROR",
      message: expect.stringContaining("outside service"),
    });
  });
});

describe("the time limit on a call", () => {
  it.each([
    ["45 s by default", {}, 45_000],
    ["the caller's own", { timeoutMs: ENGINE_UPLOAD_TIMEOUT_MS }, 120_000],
  ])("is %s", async (_name, init, expected) => {
    const { asked, signal } = timeLimit();
    answer(JSON.stringify({ data: null, error: null }));
    await engineFetch("/scans", init);
    expect(asked).toHaveBeenCalledWith(expected);
    expect(vi.mocked(fetch).mock.calls[0]![1]?.signal).toBe(signal);
  });

  it.each([
    ["GET", { method: "GET" }, "answer in time. Try again."],
    ["POST", { method: "POST" }, "may still have happened. Reload the page before you try again."],
    ["DELETE", { method: "DELETE" }, "may still have happened. Reload the page before you try again."],
    ["GET that changes state", { changesState: true }, "may still have happened."],
  ])("fails a %s that runs out with a 504 that says what to do", async (_name, init, advice) => {
    const { runOut } = timeLimit();
    neverAnswers(runOut);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failure = engineFetch("/scans", init);
    await expect(failure).rejects.toMatchObject({ kind: "EngineTimeout", message: expect.stringContaining(advice) });
  });

  it("does not call a caller's own abort a timeout", async () => {
    timeLimit();
    const caller = new AbortController();
    caller.abort(new DOMException("left the page", "AbortError"));
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      init.signal?.throwIfAborted();
      return new Response(null);
    });
    await expect(engineFetch("/scans", { signal: caller.signal })).rejects.toMatchObject({
      kind: "EngineUnreachable",
      cause: { name: "AbortError" },
    });
  });

  it.each([200, 500])("covers reading the body of a %i answer", async (status) => {
    const { runOut } = timeLimit();
    const body = new ReadableStream({ pull: (stream) => stream.error(runOut()) });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status })),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(engineFetch("/scans")).rejects.toMatchObject({ kind: "EngineTimeout" });
  });
});

describe("engineJson", () => {
  it("unwraps data and parses it with the contract schema", async () => {
    answer(JSON.stringify({ data: { scans: [], nextCursor: null }, error: null }));
    expect(await engineJson(ScanListSchema, "/scans")).toEqual({ scans: [], nextCursor: null });
  });
});
