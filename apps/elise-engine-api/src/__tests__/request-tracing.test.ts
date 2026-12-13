import { Effect, Option, Tracer } from "effect";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runEffect } from "#/lib/effect-query";
import { requestTracing } from "#/lib/request-tracing";
import { buildApp } from "#/index";
import type { AppDeps, AppEnv, Telemetry } from "#/types/variables";
import { fakeBindings, TEST_TOKEN, testExecutionContext } from "./fake-bindings";
import { recordingTracer } from "./recording-tracer";
import { testDeps } from "./test-deps";

const ACCOUNT = "0b8c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4";
const ACCOUNT_KEY = "elise.account.id";
const TRACE_PATH = "/scans/abc/trace";

type Enabled = Extract<Telemetry, { enabled: true }>;

type CallOptions = {
  telemetry?: Partial<Enabled>;
  deps?: Partial<AppDeps>;
  headers?: Record<string, string>;
  withoutExecutionContext?: boolean;
  path?: string;
};

const callWith = async ({
  telemetry = {},
  deps = {},
  headers = {},
  withoutExecutionContext,
  path = TRACE_PATH,
}: CallOptions = {}) => {
  const recording = recordingTracer();
  const pending: Promise<unknown>[] = [];
  const context: ExecutionContext = {
    ...testExecutionContext,
    waitUntil: (promise) => void pending.push(promise),
  };
  const enabled: Enabled = {
    enabled: true,
    tracer: recording.tracer,
    sampleRate: 1,
    exportSpans: async () => undefined,
    ...telemetry,
  };
  const { app } = buildApp(testDeps({ telemetry: enabled, ...deps }));
  const res = await app.fetch(
    new Request(`http://localhost${path}`, { headers }),
    fakeBindings().env,
    withoutExecutionContext ? undefined : context,
  );
  await Promise.all(pending);
  return { res, spans: recording.spans };
};

describe("request tracing", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens a root span named after the route pattern", async () => {
    const { spans } = await callWith();

    expect(spans.map((span) => span.name)).toEqual(["GET /scans/:scanId/trace"]);
  });

  it("puts the Account id on the root span once the access check passes, by default", async () => {
    const { spans } = await callWith({
      deps: { sessionUserId: async () => "user-1", userHasAccount: async () => true },
      headers: { "x-account-id": ACCOUNT },
    });

    expect(spans[0]?.attributes.get(ACCOUNT_KEY)).toBe(ACCOUNT);
  });

  it("leaves the Account id off the span on a 403", async () => {
    const { res, spans } = await callWith({
      deps: { sessionUserId: async () => "user-1", userHasAccount: async () => false },
      headers: { "x-account-id": ACCOUNT },
    });

    expect([res.status, spans[0]?.attributes.has(ACCOUNT_KEY)]).toEqual([403, false]);
  });

  it("leaves the Account id off the span when the switch is off", async () => {
    const { spans } = await callWith({
      telemetry: { accountIdOnSpans: false },
      deps: { sessionUserId: async () => "user-1", userHasAccount: async () => true },
      headers: { "x-account-id": ACCOUNT },
    });

    expect(spans[0]?.attributes.has(ACCOUNT_KEY)).toBe(false);
  });

  it("puts the Account id on the span once requirePower passes, and not on a 403", async () => {
    const power = (allowed: boolean) =>
      callWith({
        path: "/usage/credit/entries",
        deps: { sessionUserId: async () => "user-1", userHasPower: async () => allowed },
        headers: { "x-account-id": ACCOUNT },
      });
    const granted = await power(true);
    const refused = await power(false);

    expect([
      granted.spans[0]?.attributes.get(ACCOUNT_KEY),
      refused.res.status,
      refused.spans[0]?.attributes.has(ACCOUNT_KEY),
    ]).toEqual([ACCOUNT, 403, false]);
  });

  it("records nothing for an unsampled request", async () => {
    const { spans } = await callWith({ telemetry: { sampleRate: 0 } });

    expect(spans).toEqual([]);
  });

  it.each([
    ["a sampled flag of 00", "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00", 1, 0],
    ["a sampled flag of 01 over a rate of 0", "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01", 0, 1],
  ])("lets an incoming traceparent with %s win over the rate", async (_label, traceparent, rate, recorded) => {
    const { spans } = await callWith({ telemetry: { sampleRate: rate }, headers: { traceparent } });

    expect(spans).toHaveLength(recorded);
  });

  it("returns the same response when the exporter fails", async () => {
    const ok = await callWith();
    const failing = await callWith({
      telemetry: {
        exportSpans: async () => {
          throw new Error("exporter down");
        },
      },
    });

    expect([failing.res.status, await failing.res.text()]).toEqual([ok.res.status, await ok.res.text()]);
  });

  it("hands the sampled spans to the exporter as one batch", async () => {
    const batches: number[] = [];
    await callWith({ telemetry: { exportSpans: async (spans) => void batches.push(spans.length) } });

    expect(batches).toEqual([1]);
  });

  it("returns the same response when the tracer cannot create a span", async () => {
    const ok = await callWith();
    const broken = Tracer.make({
      span: () => {
        throw new Error("tracer down");
      },
      context: (f) => f(),
    });
    const failing = await callWith({ telemetry: { tracer: broken } });

    expect([failing.res.status, await failing.res.text()]).toEqual([ok.res.status, await ok.res.text()]);
  });

  it("returns the same response when the request has no execution context", async () => {
    const ok = await callWith();
    const bare = await callWith({ withoutExecutionContext: true });

    expect([bare.res.status, await bare.res.text()]).toEqual([ok.res.status, await ok.res.text()]);
  });

  it("still ends and flushes the root span when the rest of the chain rejects", async () => {
    const recording = recordingTracer();
    const batches: string[][] = [];
    const pending: Promise<unknown>[] = [];
    const context: ExecutionContext = { ...testExecutionContext, waitUntil: (promise) => void pending.push(promise) };
    const app = new Hono<AppEnv>();
    app.use(
      "*",
      requestTracing(
        testDeps({
          telemetry: {
            enabled: true,
            tracer: recording.tracer,
            sampleRate: 1,
            exportSpans: async (spans) => void batches.push(spans.map((span) => span.name)),
            accountIdOnSpans: false,
          },
        }),
      ),
    );
    app.get("/x", () => {
      throw new Error("boom");
    });
    app.onError((error) => {
      throw error;
    });

    const outcome = await Promise.resolve(
      app.fetch(new Request("http://localhost/x"), fakeBindings().env, context),
    ).catch((error) => error);
    await Promise.all(pending);

    expect([outcome instanceof Error ? outcome.message : "resolved", batches]).toEqual(["boom", [["GET /x"]]]);
  });

  it("parents a handler's effect span under the root span and flushes both as one batch", async () => {
    const batches: string[][] = [];
    const { spans } = await callWith({
      telemetry: { exportSpans: async (sent) => void batches.push(sent.map((span) => span.name)) },
      deps: {
        sessionUserId: async () => "user-1",
        userHasAccount: () => runEffect(Effect.succeed(true).pipe(Effect.withSpan("child"))),
      },
      headers: { "x-account-id": ACCOUNT },
    });
    const child = spans.find((span) => span.name === "child");

    expect([batches, child && Option.isSome(child.parent) ? child.parent.value.spanId : null]).toEqual([
      [["GET /scans/:scanId/trace", "child"]],
      "span-1",
    ]);
  });

  it.each([
    ["no extra header", {}],
    ["a vouched x-account-id header", { "x-account-id": ACCOUNT }],
  ])("keeps the bearer token and a repo URL out of every span, with %s", async (_label, extra) => {
    const { res, spans } = await callWith({
      telemetry: { accountIdOnSpans: true },
      headers: { authorization: `Bearer ${TEST_TOKEN}`, ...extra },
    });
    const dump = JSON.stringify(
      spans.map((span) => [span.name, [...span.attributes.entries()].filter(([key]) => key !== ACCOUNT_KEY)]),
    );

    expect([res.status === 401, [ACCOUNT, TEST_TOKEN].filter((secret) => dump.includes(secret))]).toEqual([false, []]);
  });

  it("puts a vouched Account id on the span only under the Account key", async () => {
    const { spans } = await callWith({
      telemetry: { accountIdOnSpans: true },
      headers: { authorization: `Bearer ${TEST_TOKEN}`, "x-account-id": ACCOUNT },
    });

    expect(spans[0]?.attributes.get(ACCOUNT_KEY)).toBe(ACCOUNT);
  });

  it("makes no network call with tracing off", async () => {
    const calls: unknown[] = [];
    vi.stubGlobal("fetch", async (...args: unknown[]) => void calls.push(args));
    const { app } = buildApp(testDeps());
    const res = await app.fetch(new Request(`http://localhost${TRACE_PATH}`), fakeBindings().env, testExecutionContext);

    expect([res.status, calls]).toEqual([401, []]);
  });
});
