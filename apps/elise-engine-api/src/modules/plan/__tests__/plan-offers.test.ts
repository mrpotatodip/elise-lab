import { platformMasterPlans } from "@repo/db-elise/schema";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { PlanOffersSchema } from "@repo/contracts/elise";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";

let test: TestDb;
let accountId: string;
const app = tenantRouteApp(() => test, { sessionUserId: async () => "user-1" });

beforeAll(async () => {
  test = await openTestDb();
  accountId = (await seedTenant(test, "acme")).tenantId;
});

afterAll(async () => {
  await test.close();
});

describe("GET /usage/plan/offers", () => {
  it("offers the Business plan and no other: $35, 20 members, no credit", async () => {
    const res = await callAs(app, accountId, "/usage/plan/offers");
    const body = z.object({ data: PlanOffersSchema, error: z.null() }).parse(await res.json());

    expect(res.status).toBe(200);
    expect(body.data).toEqual([
      {
        key: "runner",
        label: "Business",
        monthlyPriceUsd: 35,
        yearlyPriceUsd: null,
        lifetimePriceUsd: null,
        includedCreditUsd: 0,
        maxMembers: 20,
      },
    ]);
  });

  it("shows the yearly price only once the plan has its Stripe yearly price", async () => {
    await test.raw
      .update(platformMasterPlans)
      .set({ stripeYearlyPriceId: "price_runner_year_test" })
      .where(eq(platformMasterPlans.key, "runner"));
    const res = await callAs(app, accountId, "/usage/plan/offers");
    const body = z.object({ data: PlanOffersSchema, error: z.null() }).parse(await res.json());
    await test.raw
      .update(platformMasterPlans)
      .set({ stripeYearlyPriceId: null })
      .where(eq(platformMasterPlans.key, "runner"));
    expect(body.data.map((offer) => offer.yearlyPriceUsd)).toEqual([350]);
  });

  it("lists Starter then Business once Starter is enabled, Starter at $6 a month and $60 a year for 3 people", async () => {
    await test.raw
      .update(platformMasterPlans)
      .set({ enabled: true, stripeYearlyPriceId: "price_year_test", stripeLifetimePriceId: "price_lifetime_test" })
      .where(inArray(platformMasterPlans.key, ["solo", "runner"]));
    const res = await callAs(app, accountId, "/usage/plan/offers");
    const body = z.object({ data: PlanOffersSchema, error: z.null() }).parse(await res.json());
    await test.raw
      .update(platformMasterPlans)
      .set({ enabled: false, stripeYearlyPriceId: null, stripeLifetimePriceId: null })
      .where(eq(platformMasterPlans.key, "solo"));
    await test.raw
      .update(platformMasterPlans)
      .set({ stripeYearlyPriceId: null, stripeLifetimePriceId: null })
      .where(eq(platformMasterPlans.key, "runner"));
    expect(
      body.data.map(({ key, label, monthlyPriceUsd, yearlyPriceUsd, lifetimePriceUsd, maxMembers }) => ({
        key,
        label,
        monthlyPriceUsd,
        yearlyPriceUsd,
        lifetimePriceUsd,
        maxMembers,
      })),
    ).toEqual([
      {
        key: "solo",
        label: "Starter",
        monthlyPriceUsd: 6,
        yearlyPriceUsd: 60,
        lifetimePriceUsd: null,
        maxMembers: 3,
      },
      {
        key: "runner",
        label: "Business",
        monthlyPriceUsd: 35,
        yearlyPriceUsd: 350,
        lifetimePriceUsd: 699,
        maxMembers: 20,
      },
    ]);
  });

  it("calls the older starter Plan Duo and keeps it off sale", async () => {
    const [older] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "starter"));

    expect([older.label, older.enabled]).toEqual(["Duo", false]);
  });
});
