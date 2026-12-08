import { Effect, Layer } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Engine, engineFetchEffect, engineJsonEffect } from "#/lib/engine-effect";
import { EngineFailure } from "#/lib/engine-failure";
import { runEngine } from "#/lib/run-engine";
import { sessionFor } from "#/modules/auth/server/session";
import { ScanListSchema, type Me } from "@repo/contracts/elise";

const answer = (body: string, status = 200) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, { status })),
  );

const failureOf = async (effect: Parameters<typeof runEngine>[0]): Promise<EngineFailure> => {
  const caught = await runEngine(effect).catch((error: Error) => error);
  if (!(caught instanceof EngineFailure)) throw new Error(`Expected an EngineFailure, got ${String(caught)}`);
  return caught;
};

const engineSaying = (body: Me) =>
  Layer.succeed(Engine, { fetch: () => Effect.succeed(new Response(JSON.stringify({ data: body, error: null }))) });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the five ways an engine call fails", () => {
  it("EngineTimeout: the engine does not answer in time", async () => {
    const limit = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        limit.abort(new DOMException("The operation timed out.", "TimeoutError"));
        throw limit.signal.reason;
      }),
    );
    const failure = await failureOf(engineFetchEffect("/scans"));
    expect(failure).toMatchObject({ kind: "EngineTimeout", message: expect.stringContaining("did not answer") });
  });

  it("a refusal is logged without the query, so a token or code in the path stays out of the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    answer(JSON.stringify({ data: null, error: { code: "FORBIDDEN", message: "No" } }), 403);
    await failureOf(engineFetchEffect("/auth/verify-email?token=secret-token"));
    expect(log).toHaveBeenCalledWith("engine: GET /auth/verify-email answered 403");
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret-token");
  });

  it("a broken contract is logged and reported without the query", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    answer(JSON.stringify({ data: [{ id: 1 }], error: null }));
    const failure = await failureOf(engineJsonEffect(ScanListSchema, "/scans?code=secret-code"));
    expect(failure.message).toContain("/scans:");
    expect(`${failure.message}${JSON.stringify(log.mock.calls)}`).not.toContain("secret-code");
  });

  it("an unreachable engine is logged once, redacted, with the path and no query", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("connect ECONNREFUSED for jay@example.com");
      }),
    );
    await failureOf(engineFetchEffect("/auth/verify-email?token=secret-token"));
    expect(log).toHaveBeenCalledTimes(1);
    const logged = String(log.mock.calls[0]?.[0]);
    expect(logged).toContain("/auth/verify-email");
    expect(logged).toContain("ECONNREFUSED");
    expect(logged).not.toMatch(/jay@example\.com|secret-token/);
  });

  it("EngineUnreachable: the connection fails, and the cause stays out of the message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("connect ECONNREFUSED 10.0.0.7:8787");
      }),
    );
    const failure = await failureOf(engineFetchEffect("/scans"));
    expect(failure.kind).toBe("EngineUnreachable");
    expect(failure.message).not.toContain("10.0.0.7");
  });

  it("EngineRefused: the engine says no, with its status and code", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    answer(JSON.stringify({ data: null, error: { code: "FORBIDDEN", message: "No role" } }), 403);
    const failure = await failureOf(engineFetchEffect("/scans"));
    expect(failure).toMatchObject({ kind: "EngineRefused", status: 403, code: "FORBIDDEN", message: "No role" });
  });

  it("ContractBroken: the answer has the wrong shape", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    answer(JSON.stringify({ data: [{ id: 1 }], error: null }));
    const failure = await failureOf(engineJsonEffect(ScanListSchema, "/scans"));
    expect(failure).toMatchObject({ kind: "ContractBroken", message: expect.stringContaining("/scans") });
  });

  it("NotSignedIn: there is no token", async () => {
    const failure = await failureOf(sessionFor(undefined));
    expect(failure).toMatchObject({ kind: "NotSignedIn", status: undefined });
  });

  it("NotSignedIn: the login has no account", async () => {
    const me = {
      user: { id: "u", name: "N", email: "n@example.com" },
      partyType: "person",
      isSuperuser: false,
      accounts: [],
    };
    const failure = await runEngine(sessionFor("t"), engineSaying(me)).catch((error: Error) => error);
    expect(failure).toMatchObject({ kind: "NotSignedIn" });
  });
});
