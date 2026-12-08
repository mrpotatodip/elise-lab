import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stripeGateway } from "#/modules/stripe/lib";
import type { StripeFailure, StripeGateway } from "#/modules/stripe/types";

type Sent = { url: string; method: string; headers: Record<string, string>; body: string | undefined };

const timedOut = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");
const expireEveryLimit = () => vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort(timedOut()));

const failWithSignalReason = async (_url: string, init: RequestInit) => {
  init.signal?.throwIfAborted();
  return Response.json({});
};

const fakeNetwork = (answer: (sent: Sent) => Response | Promise<Response>) => {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const request = {
      url: url.replace("https://api.stripe.com/v1", ""),
      method: String(init.method),
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body: init.body ? String(init.body) : undefined,
    };
    sent.push(request);
    return answer(request);
  });
  return sent;
};

const gateway = () => stripeGateway("sk_test_secret");
const failureOf = (call: (stripe: StripeGateway) => Effect.Effect<unknown, StripeFailure>) =>
  Effect.runPromise(Effect.flip(call(gateway())));
const portal = (stripe: StripeGateway) =>
  stripe.createPortalSession({ customerId: "cus_1", returnUrl: "https://app.test/plan" });

const CLOCK = new Date("2030-01-01T00:00:00.000Z");
const subscriptionBody = {
  id: "sub_1",
  customer: "cus_1",
  status: "active",
  cancel_at_period_end: false,
  metadata: {},
  items: { data: [{ id: "si_1", price: { id: "price_old" }, current_period_end: 1_800_000_000 }] },
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Stripe failures", () => {
  it.each([
    ["GET /customers/search", (stripe: StripeGateway) => stripe.findCustomer({ accountId: "acc_1" })],
    ["POST /billing_portal/sessions", portal],
  ])("gives %s 10 s, then fails with StripeTimeout naming the call and not the secret key", async (name, call) => {
    const limit = expireEveryLimit();
    vi.stubGlobal("fetch", failWithSignalReason);

    const failure = await failureOf(call);

    expect([failure._tag, failure.message]).toEqual(["StripeTimeout", `Stripe ${name} timed out after 10000 ms`]);
    expect(limit).toHaveBeenCalledWith(10_000);
  });

  it("fails with StripeUnreachable, keeping the cause, when the connection fails", async () => {
    const cause = new TypeError("fetch failed");
    vi.stubGlobal("fetch", async () => Promise.reject(cause));

    const failure = await failureOf(portal);

    expect([failure._tag, "cause" in failure && failure.cause]).toEqual(["StripeUnreachable", cause]);
  });

  it("fails with StripeRefused, carrying the status, when Stripe answers an error", async () => {
    fakeNetwork(() => Response.json({ error: { message: "no" } }, { status: 402 }));

    const failure = await failureOf(portal);

    expect([failure._tag, "status" in failure && failure.status]).toEqual(["StripeRefused", 402]);
  });

  it.each([
    ["an answer that is not JSON", () => new Response("<html>", { status: 200 })],
    ["JSON of the wrong shape", () => Response.json({ nothing: true })],
  ])("fails with StripeBadResponse on %s", async (_name, answer) => {
    fakeNetwork(answer);

    const failure = await failureOf(portal);

    expect(failure._tag).toBe("StripeBadResponse");
  });

  it("counts a subscription with no item as a bad response when changing its price", async () => {
    const sent = fakeNetwork(() => Response.json({ ...subscriptionBody, items: { data: [] } }));

    const failure = await Effect.runPromise(
      Effect.flip(gateway().changeSubscriptionPrice({ subscriptionId: "sub_1", priceId: "price_new" })),
    );

    expect([failure._tag, sent.map((request) => request.method)]).toEqual(["StripeBadResponse", ["GET"]]);
  });
});

describe("Stripe requests", () => {
  const bearer = { authorization: "Bearer sk_test_secret", "stripe-version": expect.any(String) };
  const form = { ...bearer, "content-type": "application/x-www-form-urlencoded" };

  it.each([
    {
      name: "findCustomer",
      call: (stripe: StripeGateway) => stripe.findCustomer({ accountId: "acc_1" }),
      answer: { data: [{ id: "cus_1" }] },
      expected: {
        url: "/customers/search?query=metadata%5B'accountId'%5D%3A'acc_1'&limit=1",
        method: "GET",
        headers: bearer,
        body: undefined,
      },
    },
    {
      name: "createCustomer",
      call: (stripe: StripeGateway) => stripe.createCustomer({ name: "acme", email: "a@b.test", accountId: "acc_1" }),
      answer: { id: "cus_1" },
      expected: {
        url: "/customers",
        method: "POST",
        headers: { ...form, "idempotency-key": "eliselab-customer-acc_1" },
        body: "name=acme&metadata%5BaccountId%5D=acc_1&email=a%40b.test",
      },
    },
    {
      name: "createPortalSession",
      call: portal,
      answer: { url: "https://billing.test" },
      expected: {
        url: "/billing_portal/sessions",
        method: "POST",
        headers: form,
        body: "customer=cus_1&return_url=https%3A%2F%2Fapp.test%2Fplan",
      },
    },
    {
      name: "endSubscriptionAtPeriodEnd",
      call: (stripe: StripeGateway) => stripe.endSubscriptionAtPeriodEnd("sub_1"),
      answer: { id: "sub_1" },
      expected: { url: "/subscriptions/sub_1", method: "POST", headers: form, body: "cancel_at_period_end=true" },
    },
    {
      name: "cancelSubscription",
      call: (stripe: StripeGateway) => stripe.cancelSubscription("sub_1"),
      answer: { id: "sub_1" },
      expected: { url: "/subscriptions/sub_1", method: "DELETE", headers: bearer, body: undefined },
    },
    {
      name: "listSubscriptions",
      call: (stripe: StripeGateway) => stripe.listSubscriptions("cus_1"),
      answer: { data: [{ id: "sub_1", status: "active", cancel_at_period_end: false }] },
      expected: { url: "/subscriptions?customer=cus_1&limit=100", method: "GET", headers: bearer, body: undefined },
    },
    {
      name: "retrieveSubscription",
      call: (stripe: StripeGateway) => stripe.retrieveSubscription("sub_1"),
      answer: subscriptionBody,
      expected: { url: "/subscriptions/sub_1", method: "GET", headers: bearer, body: undefined },
    },
  ])("$name sends its request", async ({ call, answer, expected }) => {
    const sent = fakeNetwork(() => Response.json(answer));

    await Effect.runPromise(call(gateway()));

    expect(sent).toEqual([expected]);
  });

  it("changeSubscriptionPrice reads the subscription, then posts its item and the new price", async () => {
    const sent = fakeNetwork(({ method }) => Response.json(method === "GET" ? subscriptionBody : { id: "sub_1" }));

    await Effect.runPromise(gateway().changeSubscriptionPrice({ subscriptionId: "sub_1", priceId: "price_new" }));

    expect(sent.map(({ method, body }) => [method, body])).toEqual([
      ["GET", undefined],
      ["POST", "items%5B0%5D%5Bid%5D=si_1&items%5B0%5D%5Bprice%5D=price_new"],
    ]);
  });

  it.each([
    {
      name: "a subscription",
      lifetimePlanId: undefined,
      expected: {
        mode: "subscription",
        "subscription_data[metadata][accountId]": "acc_1",
      },
    },
    {
      name: "a lifetime payment, expiring one hour from now",
      lifetimePlanId: "plan_1",
      expected: {
        mode: "payment",
        "payment_intent_data[metadata][accountId]": "acc_1",
        "payment_intent_data[metadata][lifetimePlanId]": "plan_1",
        "invoice_creation[enabled]": "true",
        expires_at: String(Math.floor(CLOCK.getTime() / 1000) + 3600),
      },
    },
  ])("createCheckoutSession sends $name for the Account", async ({ lifetimePlanId, expected }) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(CLOCK);
    const sent = fakeNetwork(() => Response.json({ url: "https://checkout.test" }));

    await Effect.runPromise(
      gateway().createCheckoutSession({
        customerId: "cus_1",
        accountId: "acc_1",
        priceId: "price_1",
        lifetimePlanId,
        successUrl: "https://app.test/ok",
        cancelUrl: "https://app.test/no",
      }),
    );

    const body = new URLSearchParams(sent[0].body);
    expect([sent[0].method, sent[0].headers["content-type"], sent[0].headers["idempotency-key"]]).toEqual([
      "POST",
      "application/x-www-form-urlencoded",
      undefined,
    ]);
    expect(Object.fromEntries(body)).toEqual({
      ...expected,
      customer: "cus_1",
      client_reference_id: "acc_1",
      "line_items[0][price]": "price_1",
      "line_items[0][quantity]": "1",
      "payment_method_types[0]": "card",
      allow_promotion_codes: "false",
      "tax_id_collection[enabled]": "true",
      "customer_update[name]": "auto",
      "customer_update[address]": "auto",
      success_url: "https://app.test/ok",
      cancel_url: "https://app.test/no",
      "branding_settings[display_name]": "EliseLAB",
    });
  });

  it("builds a lifetime checkout's expiry when the effect runs, not when it is made", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(CLOCK);
    const sent = fakeNetwork(() => Response.json({ url: "https://checkout.test" }));
    const checkout = gateway().createCheckoutSession({
      customerId: "cus_1",
      accountId: "acc_1",
      priceId: "price_1",
      lifetimePlanId: "plan_1",
      successUrl: "https://app.test/ok",
      cancelUrl: "https://app.test/no",
    });

    vi.setSystemTime(new Date(CLOCK.getTime() + 60_000));
    await Effect.runPromise(checkout);

    expect(new URLSearchParams(sent[0].body).get("expires_at")).toBe(String(CLOCK.getTime() / 1000 + 60 + 3600));
  });

  it("retrievePayment reads the payment, then its disputes", async () => {
    const sent = fakeNetwork(({ url }) =>
      Response.json(
        url.includes("/disputes")
          ? { data: [{ status: "lost" }] }
          : { id: "pi_1", status: "succeeded", metadata: {}, latest_charge: { refunded: true } },
      ),
    );

    const payment = await Effect.runPromise(gateway().retrievePayment("pi_1"));

    expect([sent.map(({ url }) => url), payment.refunded, payment.disputeStatuses]).toEqual([
      ["/payment_intents/pi_1?expand[]=latest_charge", "/disputes?payment_intent=pi_1&limit=100"],
      true,
      ["lost"],
    ]);
  });
});
