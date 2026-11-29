import { Effect } from "effect";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "#/index";
import { BILLING_NO_PLAN_MESSAGE, type PlanState } from "#/modules/billing";
import type { MonthSpend } from "#/modules/usage";
import type { Bindings } from "#/types/variables";
import { fakeBindings, TEST_TOKEN, testExecutionContext } from "./fake-bindings";
import { memoryScanRepo } from "./memory-scan-repo";
import { testDeps } from "./test-deps";

const ACCOUNT = "0b8c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4";
const REPO = "https://github.com/octocat/Hello-World";
const headers = { authorization: `Bearer ${TEST_TOKEN}`, "x-account-id": ACCOUNT, "content-type": "application/json" };

const NO_SPEND: MonthSpend = {
  spentUsd: 0,
  scans: 0,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  budgetOverrideUsd: null,
  budgetAllowanceUsd: null,
  platformSpentUsd: 0,
  platformReservedUsd: 0,
  ownKey: false,
  plan: null,
};
const PRO: PlanState = {
  planKey: "pro",
  includedCreditUsd: 49,
  keySource: "platform",
  creditMarkup: 1.5,
  creditBalanceUsd: 100,
  monthlyScanAllowance: null,
  hostedScansAllowed: true,
  maxMembers: 5,
  status: "active",
  pastDueSince: null,
};
const BYOK: PlanState = { ...PRO, planKey: "byok", keySource: "account", includedCreditUsd: 0, creditBalanceUsd: 0 };

let spend: MonthSpend = NO_SPEND;

const app = buildApp(
  testDeps({
    scanRepo: () => memoryScanRepo().repo,
    monthSpend: () => Effect.sync(() => spend),
  }),
).app;

beforeEach(() => {
  spend = NO_SPEND;
});

const post = (env: Bindings, body: { repo: string; profile: string }) =>
  app.fetch(
    new Request("http://localhost/scans", { method: "POST", headers, body: JSON.stringify(body) }),
    env,
    testExecutionContext,
  );
const ErrorBodySchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

describe("POST /scans: a Monthly budget refusal names the profile that fits", () => {
  it("refuses deep under a $40 Monthly budget, names standard and takes no hold", async () => {
    spend = { ...NO_SPEND, plan: PRO, budgetOverrideUsd: 40 };
    const { env, createdFull } = fakeBindings();
    const res = await post(env, { repo: REPO, profile: "deep" });
    const error = ErrorBodySchema.parse(await res.json()).error;

    expect(res.status).toBe(429);
    expect(error.code).toBe("MONTHLY_BUDGET_EXCEEDED");
    expect(error.message).toContain("standard");
    expect(error.message).not.toContain("quick");
    expect(createdFull).toHaveLength(0);
  });

  it("names the biggest profile that fits after what the month already spent", async () => {
    spend = { ...NO_SPEND, plan: PRO, budgetOverrideUsd: 40, spentUsd: 8 };
    const { env } = fakeBindings();
    const res = await post(env, { repo: REPO, profile: "deep" });

    expect(ErrorBodySchema.parse(await res.json()).error.message).toContain("quick");
  });

  it("says no profile fits, and what is left, when even quick is too much", async () => {
    spend = { ...NO_SPEND, plan: PRO, budgetOverrideUsd: 20, spentUsd: 8 };
    const { env } = fakeBindings();
    const res = await post(env, { repo: REPO, profile: "standard" });
    const error = ErrorBodySchema.parse(await res.json()).error;

    expect(error.code).toBe("MONTHLY_BUDGET_EXCEEDED");
    expect(error.message).toContain("too low for any profile");
    expect(error.message).toContain("$8.00");
  });
});

const RUNNER: PlanState = {
  ...PRO,
  planKey: "runner",
  keySource: "account",
  includedCreditUsd: 0,
  creditBalanceUsd: 0,
  hostedScansAllowed: false,
};
const RUNNER_ONLY_OTHER_KEY: PlanState = { ...RUNNER, planKey: "runner-team" };
const RUNNER_KEY_HOSTED_OK: PlanState = { ...RUNNER, hostedScansAllowed: true };
const RUNNER_ID = "5d1f0c52-8a37-4f0e-9b6a-2c4d7e8f9a01";
const postWith = (env: Bindings, body: { repo: string; profile: string; runner_id?: string }) =>
  app.fetch(
    new Request("http://localhost/scans", { method: "POST", headers, body: JSON.stringify(body) }),
    env,
    testExecutionContext,
  );

describe("POST /scans: the Runner plan runs Scans on a Runner only", () => {
  it.each([
    ["a Runner Scan on the Runner plan", { ...NO_SPEND, plan: RUNNER }, { runner_id: RUNNER_ID }, 201, null, 1],
    ["a hosted Scan on the Runner plan", { ...NO_SPEND, plan: RUNNER, ownKey: true }, {}, 429, "RUNNER_PLAN_HOSTED", 0],
    [
      "a hosted Scan on a plan the catalogue marks Runner-only, whatever its key",
      { ...NO_SPEND, plan: RUNNER_ONLY_OTHER_KEY, ownKey: true },
      {},
      429,
      "RUNNER_PLAN_HOSTED",
      0,
    ],
    [
      "a hosted Scan on a plan keyed runner that the catalogue allows",
      { ...NO_SPEND, plan: RUNNER_KEY_HOSTED_OK, ownKey: true },
      {},
      201,
      null,
      1,
    ],
    ["a Runner Scan with no plan", NO_SPEND, { runner_id: RUNNER_ID }, 429, "NO_ACTIVE_PLAN", 0],
    ["a hosted Scan with no plan", NO_SPEND, {}, 429, "NO_ACTIVE_PLAN", 0],
  ])("%s", async (_name, account, extra, status, code, started) => {
    spend = account;
    const { env, createdFull } = fakeBindings();
    const res = await postWith(env, { repo: REPO, profile: "quick", ...extra });

    expect(res.status).toBe(status);
    expect(
      z.object({ error: z.object({ code: z.string() }).nullable() }).parse(await res.json()).error?.code ?? null,
    ).toBe(code);
    expect(createdFull).toHaveLength(started);
  });

  it("names the Runners page in the hosted refusal", async () => {
    spend = { ...NO_SPEND, plan: RUNNER };
    const { env } = fakeBindings();
    const res = await post(env, { repo: REPO, profile: "quick" });

    expect(ErrorBodySchema.parse(await res.json()).error.message).toContain("Runners");
  });
});

const TRIAL: PlanState = {
  ...RUNNER,
  planKey: "solo",
  maxMembers: 1,
  trialEndsAt: new Date("2999-01-01T00:00:00Z"),
};

describe("POST /scans: the free Trial", () => {
  it.each([
    ["a first Runner Scan starts it", { runner_id: RUNNER_ID }, 201, 1],
    ["a hosted Scan, which it cannot run, does not", {}, 429, 0],
  ])("%s", async (_name, extra, status, trials) => {
    const asked: string[] = [];
    const trialApp = buildApp(
      testDeps({
        scanRepo: () => memoryScanRepo().repo,
        monthSpend: () => Effect.succeed(NO_SPEND),
        startTrial: (_db, accountId) => Effect.sync(() => (asked.push(accountId), TRIAL)),
      }),
    ).app;
    const res = await trialApp.fetch(
      new Request("http://localhost/scans", {
        method: "POST",
        headers,
        body: JSON.stringify({ repo: REPO, profile: "quick", ...extra }),
      }),
      fakeBindings().env,
      testExecutionContext,
    );

    expect(res.status).toBe(status);
    expect(asked).toHaveLength(trials);
  });
});

describe("POST /scans: cloud Scans are not offered", () => {
  it("refuses a Scan with no Runner, even from an Account with its own key", async () => {
    const closed = buildApp(
      testDeps({
        cloudScansOffered: false,
        scanRepo: () => memoryScanRepo().repo,
        monthSpend: () => Effect.succeed({ ...NO_SPEND, ownKey: true }),
      }),
    ).app;
    const { env, createdFull } = fakeBindings();
    const res = await closed.fetch(
      new Request("http://localhost/scans", { method: "POST", headers, body: JSON.stringify({ repo: REPO }) }),
      env,
      testExecutionContext,
    );

    expect(res.status).toBe(400);
    expect(ErrorBodySchema.parse(await res.json()).error.message).toContain("cloud Scans are not offered");
    expect(createdFull).toHaveLength(0);
  });
});

describe("POST /scans: a full Scan on the platform's key needs a Plan", () => {
  it("refuses an Account with no Plan and no key of its own with NO_ACTIVE_PLAN", async () => {
    const { env, createdFull } = fakeBindings();
    const res = await post(env, { repo: REPO, profile: "quick" });

    expect(res.status).toBe(429);
    expect(ErrorBodySchema.parse(await res.json()).error).toEqual({
      code: "NO_ACTIVE_PLAN",
      message: BILLING_NO_PLAN_MESSAGE,
    });
    expect(createdFull).toHaveLength(0);
  });

  it.each([
    ["no Plan and a key of its own", { ...NO_SPEND, ownKey: true }],
    ["a bring-your-own-key Plan", { ...NO_SPEND, plan: BYOK, ownKey: true }],
    ["a platform Plan", { ...NO_SPEND, plan: PRO }],
  ])("starts a full Scan for %s", async (_name, account) => {
    spend = account;
    const { env, createdFull } = fakeBindings();
    const res = await post(env, { repo: REPO, profile: "quick" });

    expect(res.status).toBe(201);
    expect(createdFull).toHaveLength(1);
  });
});
