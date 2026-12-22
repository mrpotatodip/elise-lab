import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeBindings } from "#/__tests__/fake-bindings";
import { neonScanRepo } from "#/__tests__/keyed-test-deps";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { RUNNER_DIFF_SCAN_UNSUPPORTED } from "#/modules/runners/constants";
import { createScanSvc } from "#/modules/scans/handlers";
import type { MonthSpend } from "#/modules/usage";

const RUNNER = "0b8c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4";
const SPEND: MonthSpend = {
  spentUsd: 0,
  scans: 0,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  budgetOverrideUsd: null,
  budgetAllowanceUsd: null,
  platformSpentUsd: 0,
  platformReservedUsd: 0,
  ownKey: false,
  plan: {
    planKey: "runner",
    includedCreditUsd: 0,
    keySource: "account",
    creditMarkup: 1,
    creditBalanceUsd: 0,
    monthlyScanAllowance: null,
    hostedScansAllowed: true,
    maxMembers: 5,
    status: "active",
    pastDueSince: null,
  },
};
const INPUT = { repo: "https://github.com/octocat/Hello-World", ref: "feature/login", runner_id: RUNNER };

let test: TestDb;
let tenantId: string;

beforeAll(async () => {
  test = await openTestDb();
  tenantId = (await seedTenant(test, "diff-start")).tenantId;
});

afterAll(async () => {
  await test.close();
});

const start = (sources: string[], repo = INPUT.repo, diff = { base: "main" }) => {
  const bindings = fakeBindings();
  const queued = createScanSvc(
    bindings.env,
    neonScanRepo(test.http),
    tenantId,
    { ...INPUT, repo },
    SPEND,
    undefined,
    () => Effect.succeed(sources),
    undefined,
    diff,
  );
  return { bindings, queued };
};

describe("a diff Scan started from engine code", () => {
  it("is recorded as a diff Scan of the pull request's head, carries its base to the Runner's job and shows no base", async () => {
    const { bindings, queued } = start(["git", "diff_scan"]);

    const answer = await Effect.runPromise(queued);

    const recorded = await Effect.runPromise(neonScanRepo(test.http).get(tenantId, answer.scanId));
    expect(recorded).toMatchObject({ kind: "diff", ref: "feature/login" });
    expect(bindings.createdFull[0]?.params).toMatchObject({ kind: "diff", options: { diffBase: "main" } });
    expect(answer).not.toHaveProperty("diffBase");
  });

  it("is refused on a Runner that cannot do one, and starts nothing", async () => {
    const { bindings, queued } = start(["git", "verify_fix"], "https://github.com/octocat/Spoon-Knife");

    const refused = await Effect.runPromise(Effect.flip(queued));

    expect(refused).toMatchObject({ _tag: "Invalid", message: RUNNER_DIFF_SCAN_UNSUPPORTED });
    expect(bindings.createdFull).toEqual([]);
  });
});
