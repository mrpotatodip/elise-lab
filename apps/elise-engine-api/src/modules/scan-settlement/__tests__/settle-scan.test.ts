import { Effect } from "effect";
import { eq } from "drizzle-orm";
import { platformMasterPlans, scans, tenantCreditLedger, tenantSubscriptions } from "@repo/db-elise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ScanStateValue, ScanUsage } from "@repo/contracts/elise";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { balanceEffect, holdCreditEffect } from "#/modules/credit";
import { settleScanSvc, type SettleSource } from "#/modules/scan-settlement";

let test: TestDb;
let tenantId: string;
let planlessId: string;
let counter = 0;

const HOLD_USD = 3;
const USAGE: ScanUsage = {
  inputTokens: 1000,
  outputTokens: 500,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0.5,
  turns: 3,
  durationMs: 4000,
};

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const heldScan = async (status: ScanStateValue, accountId = tenantId) => {
  counter += 1;
  const scanId = `settle-${counter}`;
  const repoId = await seedRepo(test, accountId, `https://github.com/octocat/settle-${counter}`);
  await test.raw
    .insert(scans)
    .values(
      scanValues(accountId, repoId, scanId, "2026-12-01T09:00:00Z", { status, skill: "full", maxBudgetUsd: "2.00" }),
    );
  await run(holdCreditEffect(test.pool, { tenantId: accountId, scanId, holdUsd: HOLD_USD }));
  return scanId;
};

const settle = (scanId: string, source: SettleSource, usage: ScanUsage | null, accountId = tenantId) =>
  run(settleScanSvc(test.pool, { accountId, scanId, source, usage }));

const balance = (accountId = tenantId) => run(balanceEffect(test.http, accountId));

beforeAll(async () => {
  test = await openTestDb();
  tenantId = (await seedTenant(test, "settle-account")).tenantId;
  const [pro] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "pro"));
  await test.raw.insert(tenantSubscriptions).values({ tenantId, planId: pro.id, status: "active", source: "grant" });
  await test.raw
    .insert(tenantCreditLedger)
    .values({ tenantId, kind: "topup", amountUsd: "100.0000", idempotencyKey: "settle-topup" });
  planlessId = (await seedTenant(test, "settle-planless")).tenantId;
  await test.raw
    .insert(tenantCreditLedger)
    .values({ tenantId: planlessId, kind: "topup", amountUsd: "100.0000", idempotencyKey: "settle-planless-topup" });
});

afterAll(async () => {
  await test.close();
});

describe("settling a cloud Scan's credit", () => {
  it.each([
    {
      end: "a succeeded Scan the Workflow then failed",
      row: "succeeded",
      source: { by: "workflow", status: "failed" },
      usage: USAGE,
      chargeUsd: 0.75,
    },
    {
      end: "a failed Scan the meter never read",
      row: "failed",
      source: { by: "workflow", status: "succeeded" },
      usage: null,
      chargeUsd: 0,
    },
    { end: "a Stopped Scan, by the Stop", row: "stopped", source: { by: "stop" }, usage: USAGE, chargeUsd: 0.75 },
    { end: "a Stopped Scan with no sandbox", row: "stopped", source: { by: "stop" }, usage: null, chargeUsd: 0 },
    {
      end: "a Scan whose record step failed, as the Workflow ended",
      row: "running",
      source: { by: "workflow", status: "failed" },
      usage: USAGE,
      chargeUsd: 0.75,
    },
  ] as const)(
    "charges $end $chargeUsd and gives the rest of the hold back",
    async ({ row, source, usage, chargeUsd }) => {
      const scanId = await heldScan(row);
      const before = await balance();
      const settled = await settle(scanId, source, usage);

      expect(settled).toEqual({ settled: true, chargeUsd });
      expect(await balance()).toBe(before + HOLD_USD - chargeUsd);
    },
  );

  it.each([
    {
      end: "a succeeded Scan with no cost",
      row: "succeeded",
      source: { by: "workflow", status: "succeeded" },
      reason: "missing_cost",
      planless: false,
    },
    {
      end: "a Stopped Scan the Workflow reaches",
      row: "stopped",
      source: { by: "workflow", status: "failed" },
      reason: "left_to_stop",
      planless: false,
    },
    {
      end: "a Scan of an Account with no plan",
      row: "failed",
      source: { by: "workflow", status: "failed" },
      reason: "no_plan",
      planless: true,
    },
  ] as const)("leaves the hold of $end in place", async ({ row, source, reason, planless }) => {
    const accountId = planless ? planlessId : tenantId;
    const scanId = await heldScan(row, accountId);
    const before = await balance(accountId);
    const settled = await settle(scanId, source, null, accountId);

    expect(settled).toEqual({ settled: false, reason });
    expect(await balance(accountId)).toBe(before);
  });

  it("settles a Scan once, so a second settle takes nothing more", async () => {
    const scanId = await heldScan("succeeded");
    await settle(scanId, { by: "workflow", status: "succeeded" }, USAGE);
    const before = await balance();
    const again = await settle(scanId, { by: "workflow", status: "succeeded" }, USAGE);

    expect(again).toEqual({ settled: false, reason: "nothing_held" });
    expect(await balance()).toBe(before);
  });
});
