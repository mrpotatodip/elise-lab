import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "#/index";
import type { LogRecord } from "#/lib/log";
import type { AppDeps } from "#/types/variables";
import { fakeBindings, testExecutionContext } from "./fake-bindings";
import { testDeps } from "./test-deps";

const ACCOUNT = "0b8c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4";
const SCAN = "mq3k9x2ab-11111111-2222-4333-8444-555555555555";
const HEX_32 = /^[0-9a-f]{32}$/;
const SIGNED_IN: Partial<AppDeps> = { sessionUserId: async () => "user-1", userHasAccount: async () => true };

type CallOptions = { deps?: Partial<AppDeps>; headers?: Record<string, string>; path?: string; method?: string };

const callWith = async ({ deps = {}, headers = {}, path = `/scans/${SCAN}/trace`, method }: CallOptions = {}) => {
  const sent: LogRecord[] = [];
  const pending: Promise<unknown>[] = [];
  const context: ExecutionContext = { ...testExecutionContext, waitUntil: (promise) => void pending.push(promise) };
  const logSender = () => async (records: ReadonlyArray<LogRecord>) => void sent.push(...records);
  const { app } = buildApp(testDeps({ logSender, ...deps }));
  const res = await app.fetch(new Request(`http://localhost${path}`, { headers, method }), fakeBindings().env, context);
  await Promise.all(pending);
  return { res, sent, done: sent.filter((record) => record.message === "request done") };
};

let consoleErrors: unknown[][] = [];

beforeEach(() => {
  consoleErrors = [];
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void consoleErrors.push(args));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("one line per request", () => {
  it("names the route pattern, status, duration, Account and Scan", async () => {
    const { res, done } = await callWith({ deps: SIGNED_IN, headers: { "x-account-id": ACCOUNT } });

    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({
      level: "info",
      fields: {
        requestId: expect.stringMatching(HEX_32),
        method: "GET",
        route: "/scans/:scanId/trace",
        status: res.status,
        durationMs: expect.any(Number),
        accountId: ACCOUNT,
        scanId: SCAN,
      },
    });
  });

  it("leaves the Account id off when access is refused", async () => {
    const { res, done } = await callWith({
      deps: { ...SIGNED_IN, userHasAccount: async () => false },
      headers: { "x-account-id": ACCOUNT },
    });

    expect([res.status, done[0]?.fields["accountId"]]).toEqual([403, undefined]);
  });

  it("leaves out a path value that is not a Scan id", async () => {
    const { sent } = await callWith({ path: "/scans/acme-vault" });

    expect(JSON.stringify(sent)).not.toContain("acme-vault");
  });

  it("takes the request id from an incoming traceparent", async () => {
    const { done } = await callWith({
      headers: { traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01" },
    });

    expect(done[0]?.fields["requestId"]).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
  });

  it("gives a failing request's error line and its request done line one request id", async () => {
    const { res, sent, done } = await callWith({
      deps: {
        ...SIGNED_IN,
        userHasAccount: async () => {
          throw new Error("ana@example.com https://github.com/acme/vault");
        },
      },
      headers: { "x-account-id": ACCOUNT },
    });
    const errors = sent.filter((record) => record.level === "error");

    expect([res.status, errors.length, done[0]?.fields["status"]]).toEqual([500, 1, 500]);
    expect(errors[0]?.fields["requestId"]).toBe(done[0]?.fields["requestId"]);
    expect(JSON.stringify(sent)).not.toMatch(/ana@example|acme|vault/);
  });

  it.each([
    { path: "/auth/sign-in/email", method: "POST", action: "sign-in" },
    { path: "/auth/sign-out", method: "POST", action: "sign-out" },
    { path: "/auth/request-password-reset", method: "POST", action: "password-reset-request" },
    { path: "/auth/reset-password/s3cretresettoken", method: "GET", action: "password-reset" },
    { path: "/auth/verify-email?token=s3cretresettoken", method: "GET", action: "verify-email" },
    { path: "/auth/s3cretresettoken", method: "GET", action: "other" },
  ])("names $method $path as $action, with no token", async ({ path, method, action }) => {
    const { sent, done } = await callWith({ path, method });

    expect(done[0]?.fields).toMatchObject({ route: "/auth/*", action });
    expect(JSON.stringify(sent)).not.toContain("s3cretresettoken");
  });

  it("leaves the response unchanged and reports a failing sender in the console", async () => {
    const ok = await callWith({ path: "/nothing" });
    const failing = await callWith({
      path: "/nothing",
      deps: {
        logSender: () => async () => {
          throw new Error("sender down");
        },
      },
    });

    expect([failing.res.status, await failing.res.text()]).toEqual([ok.res.status, await ok.res.text()]);
    expect(consoleErrors.flat().join("\n")).toContain("log send failed");
  });
});
