import { Effect } from "effect";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "#/index";
import { fakeBindings, TEST_TOKEN, testExecutionContext } from "#/__tests__/fake-bindings";
import { memoryScanRepo } from "#/__tests__/memory-scan-repo";
import { testDeps } from "#/__tests__/test-deps";
import type { PlanState } from "#/modules/billing";
import type { ScanOptions, ScanParams } from "#/schemas";
import { RESUME_ACTIVE_MESSAGE, RESUME_SUCCEEDED_MESSAGE } from "#/modules/scans/constants";

const ACME = "0b8c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4";
const OTHER = "1c9d2e3f-4a5b-4c6d-9e7f-8091a2b3c4d5";
const RUNNER = "runner-1";
const OPTIONS: ScanOptions = {
  skill: "full",
  model: "claude-sonnet-5-5",
  effort: "high",
  profile: "quick",
  maxBudgetUsd: 2,
};

let fake = memoryScanRepo();
let counter = 0;

const SOLO: PlanState = {
  planKey: "solo",
  includedCreditUsd: 0,
  keySource: "account",
  creditMarkup: 1,
  creditBalanceUsd: 0,
  monthlyScanAllowance: null,
  hostedScansAllowed: false,
  maxMembers: 1,
  status: "active",
  pastDueSince: null,
};

const app = buildApp(
  testDeps({
    scanRepo: () => fake.repo,
    monthSpend: () =>
      Effect.succeed({
        spentUsd: 0,
        scans: 0,
        tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        budgetOverrideUsd: null,
        budgetAllowanceUsd: null,
        platformSpentUsd: 0,
        platformReservedUsd: 0,
        ownKey: true,
        plan: SOLO,
      }),
  }),
).app;

const call = (path: string, method = "GET", accountId = ACME) =>
  app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers: { authorization: `Bearer ${TEST_TOKEN}`, "x-account-id": accountId },
    }),
    fakeBindings().env,
    testExecutionContext,
  );

const ErrorBodySchema = z.object({ data: z.null(), error: z.object({ message: z.string() }) });
const ListBodySchema = z.object({ data: z.object({ scans: z.array(z.object({ scanId: z.string() })) }) });
const ScanBodySchema = z.object({ data: z.object({ scanId: z.string(), status: z.string() }), error: z.null() });

// -----
// A Runner Scan of ACME in the given state, written through the repo
// the way the create route and the Workflow write it.
// -----
const seedScan = async (status: "running" | "failed" | "succeeded") => {
  counter += 1;
  const scanId = `memory-scan-${counter}`;
  const params: ScanParams = {
    scanId,
    accountId: ACME,
    repo: `https://github.com/octocat/memory-${counter}`,
    options: OPTIONS,
    keySource: "account",
    runnerId: RUNNER,
    createdAt: new Date().toISOString(),
  };
  const run = Effect.gen(function* () {
    const repo = yield* fake.repo.ensureRepo(ACME, params.repo);
    yield* fake.repo.create(params, repo.id, Date.now());
    if (status !== "running") yield* fake.repo.mark(ACME, scanId, { status: "running" });
    yield* fake.repo.mark(ACME, scanId, { status, error: status === "failed" ? "the agent crashed" : null });
  });
  await Effect.runPromise(run);
  return scanId;
};

beforeEach(() => {
  fake = memoryScanRepo();
});

describe("the Scan routes on the memory ScanRepo", () => {
  it.each([
    ["detail", "", "GET"],
    ["file", "/files/REPORT.md", "GET"],
    ["stop", "/stop", "POST"],
    ["resume", "/resume", "POST"],
  ])("%s answers 404 for a Scan that does not exist", async (_name, suffix, method) => {
    const response = await call(`/scans/no-such-scan${suffix}`, method);
    expect(response.status).toBe(404);
  });

  it.each([
    ["detail", "", "GET"],
    ["file", "/files/REPORT.md", "GET"],
    ["stop", "/stop", "POST"],
    ["resume", "/resume", "POST"],
  ])("%s answers 404 for another Account's Scan and leaves it alone", async (_name, suffix, method) => {
    const scanId = await seedScan("failed");
    const response = await call(`/scans/${scanId}${suffix}`, method, OTHER);
    expect(response.status).toBe(404);
    expect(fake.rows.get(scanId)?.status).toBe("failed");
  });

  it("lists only the caller's Scans", async () => {
    const scanId = await seedScan("running");
    const mine = ListBodySchema.parse(await (await call("/scans")).json());
    const theirs = ListBodySchema.parse(await (await call("/scans", "GET", OTHER)).json());
    expect({ mine: mine.data.scans.map((scan) => scan.scanId), theirs: theirs.data.scans }).toEqual({
      mine: [scanId],
      theirs: [],
    });
  });

  it("stops a running Scan", async () => {
    const scanId = await seedScan("running");
    const response = await call(`/scans/${scanId}/stop`, "POST");
    expect(ScanBodySchema.parse(await response.json()).data.status).toBe("stopped");
  });

  it.each(["failed", "succeeded"] as const)("refuses to stop a %s Scan with 409", async (status) => {
    const scanId = await seedScan(status);
    const response = await call(`/scans/${scanId}/stop`, "POST");
    expect({ status: response.status, scan: fake.rows.get(scanId)?.status }).toEqual({ status: 409, scan: status });
  });

  it("resumes a failed Scan as a new Scan that points back to it", async () => {
    const scanId = await seedScan("failed");
    const response = await call(`/scans/${scanId}/resume`, "POST");
    const queued = ScanBodySchema.parse(await response.json()).data;
    expect({ status: response.status, resumes: fake.rows.get(queued.scanId)?.resumesScanId }).toEqual({
      status: 201,
      resumes: scanId,
    });
  });

  it.each([
    ["running", RESUME_ACTIVE_MESSAGE],
    ["succeeded", RESUME_SUCCEEDED_MESSAGE],
  ] as const)("refuses to resume a %s Scan with 409", async (status, message) => {
    const scanId = await seedScan(status);
    const response = await call(`/scans/${scanId}/resume`, "POST");
    const body = ErrorBodySchema.parse(await response.json());
    expect({ status: response.status, message: body.error.message }).toEqual({ status: 409, message });
  });
});
