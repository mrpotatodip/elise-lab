import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "#/index";
import type { AppDeps } from "#/types/variables";
import { fakeBindings, TEST_TOKEN, testExecutionContext } from "./fake-bindings";
import { recordingTracer } from "./recording-tracer";
import { testDeps } from "./test-deps";

const ACCOUNT = "0b8c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4";
const ACCOUNT_KEY = "elise.account.id";

const callWith = async (
  deps: Partial<AppDeps>,
  headers: Record<string, string> = {},
  path = "/scans/abc/trace",
  repoUrl?: string,
) => {
  const recording = recordingTracer();
  const pending: Promise<unknown>[] = [];
  const context: ExecutionContext = {
    ...testExecutionContext,
    waitUntil: (promise) => void pending.push(promise),
  };
  const { app } = buildApp(testDeps({ tracer: recording.tracer, ...deps }));
  const url = repoUrl ? `http://localhost${path}?repo=${encodeURIComponent(repoUrl)}` : `http://localhost${path}`;
  const res = await app.fetch(new Request(url, { headers }), fakeBindings().env, context);
  await Promise.all(pending);
  return { res, spans: recording.spans };
};

describe("request tracing", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens a root span named after the route pattern", async () => {
    const { spans } = await callWith({});

    expect(spans.map((span) => span.name)).toEqual(["GET /scans/:scanId/trace"]);
  });

  it("puts the Account id on the root span once the access check passes, when the switch is on", async () => {
    const { spans } = await callWith(
      { accountIdOnSpans: true, sessionUserId: async () => "user-1", userHasAccount: async () => true },
      { "x-account-id": ACCOUNT },
    );

    expect(spans[0]?.attributes.get(ACCOUNT_KEY)).toBe(ACCOUNT);
  });

  it("leaves the Account id off the span on a 403, switch on", async () => {
    const { res, spans } = await callWith(
      { accountIdOnSpans: true, sessionUserId: async () => "user-1", userHasAccount: async () => false },
      { "x-account-id": ACCOUNT },
    );

    expect([res.status, spans[0]?.attributes.has(ACCOUNT_KEY)]).toEqual([403, false]);
  });

  it("leaves the Account id off the span when the switch is off", async () => {
    const { spans } = await callWith(
      { sessionUserId: async () => "user-1", userHasAccount: async () => true },
      { "x-account-id": ACCOUNT },
    );

    expect(spans[0]?.attributes.has(ACCOUNT_KEY)).toBe(false);
  });

  it("records nothing for an unsampled request", async () => {
    const { spans } = await callWith({ traceSampleRate: 0 });

    expect(spans).toEqual([]);
  });

  it.each([
    ["a sampled flag of 00", "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00", 1, 0],
    ["a sampled flag of 01 over a rate of 0", "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01", 0, 1],
  ])("lets an incoming traceparent with %s win over the rate", async (_label, traceparent, rate, recorded) => {
    const { spans } = await callWith({ traceSampleRate: rate }, { traceparent });

    expect(spans).toHaveLength(recorded);
  });

  it("returns the same response when the exporter fails", async () => {
    const ok = await callWith({});
    const failing = await callWith({
      exportSpans: async () => {
        throw new Error("exporter down");
      },
    });

    expect([failing.res.status, await failing.res.text()]).toEqual([ok.res.status, await ok.res.text()]);
  });

  it("hands the sampled spans to the exporter as one batch", async () => {
    const batches: number[] = [];
    await callWith({ exportSpans: async (spans) => void batches.push(spans.length) });

    expect(batches).toEqual([1]);
  });

  it.each([
    ["the x-account-id header", { "x-account-id": ACCOUNT }, "/scans/abc/trace", undefined],
    ["a repo URL", {}, "/scans/abc/trace", "https://github.com/octocat/Hello-World"],
    ["the service token", { authorization: `Bearer ${TEST_TOKEN}` }, "/scans/abc/trace", undefined],
  ])("never puts %s in a span", async (_label, headers, path, repoUrl) => {
    const { spans } = await callWith({}, headers, path, repoUrl);
    const dump = JSON.stringify(spans.map((span) => [span.name, [...span.attributes.entries()]]));

    expect([ACCOUNT, "octocat", "Hello-World", TEST_TOKEN].filter((secret) => dump.includes(secret))).toEqual([]);
  });

  it("makes no network call with the default tracer", async () => {
    const calls: unknown[] = [];
    vi.stubGlobal("fetch", async (...args: unknown[]) => void calls.push(args));
    const { app } = buildApp(testDeps());
    const res = await app.fetch(
      new Request("http://localhost/scans/abc/trace"),
      fakeBindings().env,
      testExecutionContext,
    );

    expect([res.status, calls]).toEqual([401, []]);
  });
});
