import { authUser, platformMasterPlans, tenantLifetimePurchases, tenantSubscriptions } from "@repo/db-elise/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CREDIT_LIFETIME_PLACES, PlanDetailsSchema, PlanOffersSchema } from "@repo/contracts/elise";
import { fakeBindings, testExecutionContext } from "#/__tests__/fake-bindings";
import { fakeStripe } from "#/__tests__/fake-stripe";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";

const SECRET = "whsec_test_secret";
const MONTHLY = "price_business_test";
const LIFETIME = "price_business_lifetime_test";
const USER = "lifetime-admin";
const env = { DASHBOARD_URL: "https://dashboard.example.test" };
const FAILED_BODY = { data: null, error: { message: "Internal server error", code: "EXTERNAL_SERVICE_ERROR" } };

let test: TestDb;
let accountId: string;
let businessId: string;
let otherIds: string[] = [];
const stripe = fakeStripe();
const app = tenantRouteApp(() => test, {
  stripe: () => stripe.gateway,
  sessionUserId: async () => USER,
  userHasPower: async () => true,
});

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const deliver = async (type: string, object: Record<string, string | null>) => {
  const body = JSON.stringify({ type, data: { object } });
  const timestamp = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`)));
  const headers = new Headers({ "stripe-signature": `t=${timestamp},v1=${signature}` });
  return app.fetch(
    new Request("http://localhost/stripe/webhook", { method: "POST", headers, body }),
    fakeBindings({ STRIPE_WEBHOOK_SECRET: SECRET }).env,
    testExecutionContext,
  );
};

const pay = (id: string, overrides: Partial<Parameters<typeof stripe.payments.set>[1]> = {}) =>
  stripe.payments.set(id, {
    id,
    status: "succeeded",
    customerId: "cus_1",
    accountId,
    lifetimePlanId: businessId,
    refunded: false,
    disputeStatuses: [],
    ...overrides,
  });

const completed = (paymentIntentId: string) =>
  deliver("checkout.session.completed", { id: "cs_1", mode: "payment", payment_intent: paymentIntentId });

const subscription = (id: string, status: string, cancelAtPeriodEnd = false) =>
  stripe.subscriptions.set(id, {
    id,
    customerId: "cus_1",
    status,
    priceId: MONTHLY,
    currentPeriodEnd: new Date("2030-01-15T00:00:00.000Z"),
    cancelAtPeriodEnd,
    accountId,
  });

const subscriptionChanged = (id: string, type = "customer.subscription.updated") => deliver(type, { id });

const rowOf = async () =>
  (await test.raw.select().from(tenantSubscriptions).where(eq(tenantSubscriptions.tenantId, accountId)))[0];

const checkout = (interval = "lifetime", planKey = "runner") =>
  callAs(app, accountId, "/usage/plan/checkout", { method: "POST", body: { planKey, interval }, env });

const fillPlaces = async (taken: number) => {
  await test.raw.insert(tenantLifetimePurchases).values(
    Array.from({ length: taken }, (_, index) => ({
      paymentIntentId: `pi_other_${index}`,
      tenantId: otherIds[index % otherIds.length],
      planId: businessId,
    })),
  );
};

beforeAll(async () => {
  test = await openTestDb();
  const acme = await seedTenant(test, "acme");
  accountId = acme.tenantId;
  for (let index = 0; index < CREDIT_LIFETIME_PLACES; index += 1) {
    otherIds.push((await seedTenant(test, `other-${index}`)).tenantId);
  }
  await test.raw
    .insert(authUser)
    .values({ id: USER, name: "Admin", email: "admin@example.com", emailVerified: true, partyId: acme.partyId });
  await test.raw
    .update(platformMasterPlans)
    .set({ stripePriceId: MONTHLY, lifetimePriceUsd: "699.00", stripeLifetimePriceId: LIFETIME })
    .where(eq(platformMasterPlans.key, "runner"));
  await test.raw
    .update(platformMasterPlans)
    .set({ enabled: true, stripePriceId: "price_starter_test", stripeLifetimePriceId: "price_starter_lifetime_test" })
    .where(eq(platformMasterPlans.key, "solo"));
  [{ id: businessId }] = await test.raw
    .select({ id: platformMasterPlans.id })
    .from(platformMasterPlans)
    .where(eq(platformMasterPlans.key, "runner"));
});

afterAll(async () => {
  await test.close();
});

beforeEach(async () => {
  stripe.reset();
  await test.raw.delete(tenantSubscriptions);
  await test.raw.delete(tenantLifetimePurchases);
});

describe("Lifetime on offer", () => {
  it("lists a one-time price only for a Plan whose row has one", async () => {
    const response = await callAs(app, accountId, "/usage/plan/offers");
    const body = z.object({ data: PlanOffersSchema }).parse(await response.json());
    expect(body.data.map((offer) => [offer.key, offer.lifetimePriceUsd])).toEqual([
      ["solo", null],
      ["runner", 699],
    ]);
  });

  it("refuses a Starter Lifetime checkout even with a Stripe lifetime price on the row", async () => {
    expect([(await checkout("lifetime", "solo")).status, stripe.checkouts.length]).toEqual([400, 0]);
  });

  it("checks out one payment on the lifetime price, for an Account with a monthly Subscription too", async () => {
    subscription("sub_1", "active");
    await subscriptionChanged("sub_1");
    const response = await checkout();
    expect([response.status, stripe.checkouts.map((made) => [made.priceId, made.lifetimePlanId])]).toEqual([
      200,
      [[LIFETIME, businessId]],
    ]);
  });

  it.each([
    { taken: CREDIT_LIFETIME_PLACES - 1, status: 200 },
    { taken: CREDIT_LIFETIME_PLACES, status: 409 },
  ])("with $taken places taken a checkout answers $status", async ({ taken, status }) => {
    await fillPlaces(taken);
    expect((await checkout()).status).toBe(status);
  });

  it("puts a refunded place back on sale", async () => {
    await fillPlaces(CREDIT_LIFETIME_PLACES);
    await test.raw
      .update(tenantLifetimePurchases)
      .set({ revokedAt: new Date() })
      .where(eq(tenantLifetimePurchases.paymentIntentId, "pi_other_0"));
    expect((await checkout()).status).toBe(200);
  });

  it("honours a payment that arrives after the last place went", async () => {
    await fillPlaces(CREDIT_LIFETIME_PLACES);
    pay("pi_1");
    await completed("pi_1");
    expect((await rowOf()).billingInterval).toBe("lifetime");
  });

  it.each(["lifetime", "month"])("refuses a %s checkout for an Account that holds a Lifetime", async (interval) => {
    pay("pi_1");
    await completed("pi_1");
    expect([(await checkout(interval)).status, stripe.checkouts.length]).toEqual([409, 0]);
  });

  it("refuses a Plan change for a Lifetime holder", async () => {
    pay("pi_1");
    await completed("pi_1");
    const response = await callAs(app, accountId, "/usage/plan/change", {
      method: "POST",
      body: { planKey: "solo" },
      env,
    });
    const body = z.object({ error: z.object({ message: z.string() }) }).parse(await response.json());
    expect([response.status, body.error.message, stripe.changes]).toEqual([
      409,
      expect.stringContaining("contact support"),
      [],
    ]);
  });
});

describe("a paid Lifetime", () => {
  it("becomes the Account's Subscription, and the Plan page says lifetime with no period end", async () => {
    pay("pi_1");
    await completed("pi_1");
    await completed("pi_1");
    const response = await callAs(app, accountId, "/usage/plan");
    const { data } = z.object({ data: PlanDetailsSchema }).parse(await response.json());
    expect([data.plan?.key, data.status, data.interval, data.currentPeriodEnd]).toEqual([
      "runner",
      "active",
      "lifetime",
      null,
    ]);
    expect(await test.raw.select().from(tenantLifetimePurchases)).toHaveLength(1);
  });

  it.each([
    { name: "an unpaid payment", overrides: { status: "processing" } },
    { name: "a payment that is not a Lifetime", overrides: { lifetimePlanId: null } },
    { name: "a payment already refunded", overrides: { refunded: true } },
  ])("gives nothing for $name", async ({ overrides }) => {
    pay("pi_1", overrides);
    await completed("pi_1");
    expect(await rowOf()).toBeUndefined();
  });

  it("is granted by the delayed payment's success event", async () => {
    pay("pi_1", { status: "processing" });
    await completed("pi_1");
    pay("pi_1");
    await deliver("checkout.session.async_payment_succeeded", { mode: "payment", payment_intent: "pi_1" });
    expect((await rowOf()).status).toBe("active");
  });

  it.each([
    { event: "charge.refunded", overrides: { refunded: true } },
    { event: "charge.dispute.created", overrides: { disputeStatuses: ["needs_response"] } },
    { event: "charge.dispute.closed", overrides: { disputeStatuses: ["lost"] } },
  ])("is removed by $event, and a late completed event does not bring it back", async ({ event, overrides }) => {
    pay("pi_1");
    await completed("pi_1");
    pay("pi_1", overrides);
    await deliver(event, { id: "ch_1", payment_intent: "pi_1" });
    await completed("pi_1");
    const [purchase] = await test.raw.select().from(tenantLifetimePurchases);
    expect([(await rowOf()).status, purchase.revokedAt instanceof Date]).toEqual(["canceled", true]);
  });

  it.each([
    { name: "a partial refund", overrides: {} },
    { name: "an inquiry", overrides: { disputeStatuses: ["warning_needs_response"] } },
    { name: "a dispute we won", overrides: { disputeStatuses: ["won"] } },
  ])("stays through $name", async ({ overrides }) => {
    pay("pi_1");
    await completed("pi_1");
    pay("pi_1", overrides);
    await deliver("charge.dispute.updated", { id: "dp_1", payment_intent: "pi_1" });
    expect((await rowOf()).status).toBe("active");
  });

  it("stays removed when a read taken before the refund is handled after it", async () => {
    pay("pi_1");
    await completed("pi_1");
    stripe.holdNextPaymentRead(async () => {
      pay("pi_1", { refunded: true });
      await deliver("charge.refunded", { id: "ch_1", payment_intent: "pi_1" });
    });
    await completed("pi_1");
    expect((await rowOf()).status).toBe("canceled");
  });

  it("records nothing, and answers 502, when Stripe fails during the transaction", async () => {
    pay("pi_1");
    stripe.holdNextPaymentRead(async () => {
      stripe.failOn("retrievePayment");
    });
    const response = await completed("pi_1");
    expect([
      response.status,
      await response.json(),
      await rowOf(),
      await test.raw.select().from(tenantLifetimePurchases),
    ]).toEqual([502, FAILED_BODY, undefined, []]);
  });

  it.each([
    { others: CREDIT_LIFETIME_PLACES - 1, warnings: 0 },
    { others: CREDIT_LIFETIME_PLACES, warnings: 1 },
  ])("with $others other holders a new purchase logs $warnings over-limit warnings", async ({ others, warnings }) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await fillPlaces(others);
    pay("pi_1");
    await completed("pi_1");
    await completed("pi_1");
    expect(warn.mock.calls.filter(([message]) => String(message).includes("over the limit"))).toHaveLength(warnings);
    warn.mockRestore();
  });

  it("stays when the second of two payments by one Account is refunded", async () => {
    pay("pi_1");
    pay("pi_2");
    await completed("pi_1");
    await completed("pi_2");
    pay("pi_2", { refunded: true });
    await deliver("charge.refunded", { id: "ch_2", payment_intent: "pi_2" });
    expect((await rowOf()).status).toBe("active");
  });
});

describe("when Stripe cannot be reached", () => {
  it.each([
    {
      name: "a webhook for a Subscription",
      run: async () => {
        subscription("sub_1", "active");
        stripe.failOn("retrieveSubscription");
        return subscriptionChanged("sub_1");
      },
    },
    {
      name: "a webhook for a payment",
      run: async () => {
        pay("pi_1");
        stripe.failOn("retrievePayment");
        return completed("pi_1");
      },
    },
    {
      name: "a checkout",
      run: async () => {
        stripe.failOn("findCustomer");
        return checkout("month");
      },
    },
    {
      name: "a Plan change",
      run: async () => {
        subscription("sub_1", "active");
        await subscriptionChanged("sub_1");
        stripe.failOn("changeSubscriptionPrice");
        return callAs(app, accountId, "/usage/plan/change", { method: "POST", body: { planKey: "solo" }, env });
      },
    },
  ])("$name answers 502 with the error envelope, so Stripe sends the event again", async ({ run }) => {
    const response = await run();
    expect([response.status, await response.json()]).toEqual([502, FAILED_BODY]);
  });
});

describe("a Lifetime over a Subscription", () => {
  it.each([
    { status: "active", ends: ["sub_1"], cancels: [] },
    { status: "past_due", ends: [], cancels: ["sub_1"] },
  ])("stops a $status one", async ({ status, ends, cancels }) => {
    subscription("sub_1", status);
    await subscriptionChanged("sub_1");
    pay("pi_1");
    await completed("pi_1");
    await completed("pi_1");
    expect([stripe.endedAtPeriodEnd, stripe.canceled]).toEqual([ends, cancels]);
  });

  it.each(["customer.subscription.updated", "customer.subscription.deleted"])(
    "is not overwritten by a late %s from the old Subscription",
    async (type) => {
      subscription("sub_1", "active");
      await subscriptionChanged("sub_1");
      pay("pi_1");
      await completed("pi_1");
      subscription("sub_1", type.endsWith("deleted") ? "canceled" : "active", true);
      await subscriptionChanged("sub_1", type);
      const row = await rowOf();
      expect([row.billingInterval, row.status, row.stripeSubscriptionId]).toEqual(["lifetime", "active", null]);
    },
  );

  it("stops a Subscription that is paid only after the Lifetime", async () => {
    pay("pi_1");
    await completed("pi_1");
    subscription("sub_late", "active");
    await subscriptionChanged("sub_late", "customer.subscription.created");
    expect([(await rowOf()).billingInterval, stripe.endedAtPeriodEnd]).toEqual(["lifetime", ["sub_late"]]);
  });

  it("logs a Subscription Checkout paid after the Lifetime for a refund by hand", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    pay("pi_1");
    await completed("pi_1");
    subscription("sub_late", "active");
    await deliver("checkout.session.completed", { id: "cs_2", mode: "subscription", subscription: "sub_late" });
    expect(JSON.parse(String(warn.mock.calls[0]?.[0]))).toMatchObject({
      message: expect.stringContaining("refund it by hand"),
      accountId,
      subscriptionId: "sub_late",
    });
    warn.mockRestore();
  });

  it("gives the Account back to the paid period of the old Subscription as soon as it is refunded", async () => {
    subscription("sub_1", "active");
    await subscriptionChanged("sub_1");
    pay("pi_1");
    await completed("pi_1");
    pay("pi_1", { refunded: true });
    await deliver("charge.refunded", { id: "ch_1", payment_intent: "pi_1" });
    const row = await rowOf();
    expect([row.billingInterval, row.status, row.cancelAtPeriodEnd]).toEqual(["month", "active", true]);
  });
});
