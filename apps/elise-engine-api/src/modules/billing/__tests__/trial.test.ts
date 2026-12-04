import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { platformMasterPlans, tenantSubscriptions } from "@repo/db-elise";
import { asTenant, openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { planOfEffect, scanBlockOf, startTrialEffect } from "#/modules/billing";
import { planDetailsEffect } from "#/modules/plan";

let test: TestDb;

const START = new Date("2026-12-01T10:00:00Z");
const END = "2026-12-08T10:00:00.000Z";
const LATER = new Date("2026-12-20T10:00:00Z");

beforeAll(async () => {
  test = await openTestDb();
});

afterAll(async () => {
  await test.close();
});

const start = (tenantId: string, now: Date) =>
  asTenant(test, tenantId, (db) => Effect.runPromise(startTrialEffect(db, tenantId, now)));
const planOf = (tenantId: string) => Effect.runPromise(planOfEffect(test.http, tenantId));
const trialOf = async (tenantId: string, now: Date) =>
  (await Effect.runPromise(planDetailsEffect(test.http, tenantId, now, { FREE_PLAN: "false" }))).trial;
const subscribe = async (tenantId: string, status: "active" | "canceled") => {
  const [plan] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "runner"));
  await test.raw.insert(tenantSubscriptions).values({ tenantId, planId: plan.id, status, source: "grant" });
};

describe("the free trial", () => {
  it("gives an Account with no Plan 7 days with Solo's limits", async () => {
    const { tenantId } = await seedTenant(test, "starts");
    expect(await trialOf(tenantId, START)).toBeNull();

    const plan = await start(tenantId, START);

    expect(plan).toMatchObject({ planKey: "solo", keySource: "account", hostedScansAllowed: false, maxMembers: 1 });
    expect(scanBlockOf(plan, true, START)).toBeNull();
    expect(await trialOf(tenantId, START)).toEqual({ status: "active", endsAt: END });
  });

  it("refuses a new Scan once the 7 days are over, saying the trial ended", async () => {
    const { tenantId } = await seedTenant(test, "ends");
    const plan = await start(tenantId, START);

    expect(scanBlockOf(plan, false, new Date("2026-12-08T09:59:59Z"))).toBeNull();
    expect(scanBlockOf(plan, false, new Date(END))).toMatchObject({
      code: "NO_ACTIVE_PLAN",
      message: expect.stringContaining("trial has ended"),
    });
    expect(await trialOf(tenantId, LATER)).toEqual({ status: "used", endsAt: END });
  });

  it("never starts a second time", async () => {
    const { tenantId } = await seedTenant(test, "again");
    await start(tenantId, START);
    await start(tenantId, LATER);

    expect(scanBlockOf(await planOf(tenantId), false, LATER)).not.toBeNull();
    expect(await trialOf(tenantId, LATER)).toEqual({ status: "used", endsAt: END });
  });

  it("is replaced by a Plan bought during it", async () => {
    const { tenantId } = await seedTenant(test, "buys");
    await start(tenantId, START);
    await subscribe(tenantId, "active");

    const plan = await planOf(tenantId);

    expect(plan).toMatchObject({ planKey: "runner", maxMembers: 20 });
    expect(scanBlockOf(plan, true, LATER)).toBeNull();
    expect(await trialOf(tenantId, START)).toBeNull();
  });

  it("does not start for an Account that has a Subscription, even a canceled one", async () => {
    const { tenantId } = await seedTenant(test, "lapsed");
    await subscribe(tenantId, "canceled");

    expect(await start(tenantId, START)).toMatchObject({ planKey: "runner", status: "canceled" });
    expect(await trialOf(tenantId, START)).toBeNull();
  });
});
