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

  it("reads the engine error envelope", async () => {
    answer(JSON.stringify({ data: null, error: { code: "FORBIDDEN", message: "No role" } }), 403);
    await expect(engineFetch("/scans")).rejects.toMatchObject({ status: 403, code: "FORBIDDEN", message: "No role" });
  });

  it.each([
    "FREE_MEMBER_LIMIT",
    "FREE_REPO_LIMIT",
    "FREE_RUNNER_LIMIT",
    "FREE_ZIP_LIMIT",
    "FREE_SCAN_LIMIT",
    "FREE_DAILY_START_LIMIT",
    "FREE_PLAN_PAUSED",
  ])("throws %s in the form whose code reaches the browser", async (code) => {
    answer(JSON.stringify({ data: null, error: { code, message: "Free holds 1" } }), 409);
    await expect(engineFetch("/repos")).rejects.toBeInstanceOf(EngineFailure);
    await expect(engineFetch("/repos")).rejects.toMatchObject({ kind: "EngineRefused", status: 409, code });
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

  it("reads a Better Auth error body", async () => {
    answer(JSON.stringify({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" }), 401);
    await expect(engineFetch("/auth/sign-in/email")).rejects.toMatchObject({
      kind: "EngineRefused",
      status: 401,
      code: "INVALID_EMAIL_OR_PASSWORD",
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

  it("logs the method and the path without its query", async () => {
    const { runOut } = timeLimit();
    neverAnswers(runOut);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(engineFetch("/auth/verify-email?token=secret")).rejects.toMatchObject({ kind: "EngineTimeout" });
    expect(log).toHaveBeenCalledWith("engine: GET /auth/verify-email did not answer within 45 s");
  });
});

describe("engineJson", () => {
  it("unwraps data and parses it with the contract schema", async () => {
    answer(JSON.stringify({ data: { scans: [], nextCursor: null }, error: null }));
    expect(await engineJson(ScanListSchema, "/scans")).toEqual({ scans: [], nextCursor: null });
  });

  it("rejects a body that breaks the contract", async () => {
    answer(JSON.stringify({ data: { scans: "nope" }, error: null }));
    await expect(engineJson(ScanListSchema, "/scans")).rejects.toThrow("scans");
  });

  it("names the route and the missing field when the engine is older than the contract", async () => {
    answer(JSON.stringify({ data: { scans: [{ scanId: "s" }], nextCursor: null }, error: null }));
    const failure = engineJson(ScanListSchema, "/scans");
    await expect(failure).rejects.toMatchObject({ kind: "ContractBroken" });
    await expect(failure).rejects.toThrow(/unexpected response for \/scans: scans\.0\./);
    await expect(failure).rejects.toThrow("older than this dashboard");
  });
});
