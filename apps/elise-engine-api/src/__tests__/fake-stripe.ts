import { Effect } from "effect";
import { StripeUnreachable } from "#/modules/stripe/lib";
import type { StripeGateway, StripePayment, StripeSubscription } from "#/modules/stripe/types";

export type FakeStripeMethod = keyof StripeGateway;

const fakeCallFor =
  (down: Set<FakeStripeMethod>) =>
  <A>(method: FakeStripeMethod, run: () => Promise<A>) =>
    Effect.tryPromise({
      try: async () => {
        if (down.has(method)) throw new Error(`fake Stripe is down for ${method}`);
        return run();
      },
      catch: (cause) => new StripeUnreachable({ call: `fake Stripe ${method}`, cause }),
    });

const intervalOf = (priceId: string): "month" | "year" => (priceId.includes("_year") ? "year" : "month");

export const fakeStripe = () => {
  const subscriptions = new Map<string, StripeSubscription>();
  const customers: { id: string; name: string; email: string | null; accountId: string }[] = [];
  const checkouts: {
    customerId: string;
    accountId: string;
    priceId: string;
    interval: "month" | "year";
    lifetimePlanId?: string;
    successUrl: string;
    cancelUrl: string;
  }[] = [];
  const portals: { customerId: string; returnUrl: string }[] = [];
  const changes: { subscriptionId: string; priceId: string; interval: "month" | "year" }[] = [];
  const payments = new Map<string, StripePayment>();
  const endedAtPeriodEnd: string[] = [];
  const canceled: string[] = [];
  let afterPaymentRead: (() => Promise<void>) | null = null;
  const down = new Set<FakeStripeMethod>();
  const fakeCall = fakeCallFor(down);

  const failOn = (...methods: FakeStripeMethod[]) => {
    for (const method of methods) down.add(method);
  };

  const holdNextPaymentRead = (during: () => Promise<void>) => {
    afterPaymentRead = during;
  };

  const patch = (subscriptionId: string, change: Partial<StripeSubscription>) => {
    const found = subscriptions.get(subscriptionId);
    if (found) subscriptions.set(subscriptionId, { ...found, ...change });
  };

  const reset = () => {
    subscriptions.clear();
    payments.clear();
    afterPaymentRead = null;
    down.clear();
    for (const list of [customers, checkouts, portals, changes, endedAtPeriodEnd, canceled]) list.length = 0;
  };

  const gateway: StripeGateway = {
    findCustomer: ({ accountId }) =>
      fakeCall("findCustomer", async () => {
        const found = customers.find((customer) => customer.accountId === accountId);
        return found ? { id: found.id } : null;
      }),
    createCustomer: (input) =>
      fakeCall("createCustomer", async () => {
        const customer = { id: `cus_fake_${customers.length + 1}`, ...input };
        customers.push(customer);
        return { id: customer.id };
      }),
    createCheckoutSession: (input) =>
      fakeCall("createCheckoutSession", async () => {
        checkouts.push({ ...input, interval: intervalOf(input.priceId) });
        return { url: `https://checkout.stripe.test/${input.customerId}` };
      }),
    createPortalSession: (input) =>
      fakeCall("createPortalSession", async () => {
        portals.push(input);
        return { url: `https://billing.stripe.test/${input.customerId}` };
      }),
    changeSubscriptionPrice: (input) =>
      fakeCall("changeSubscriptionPrice", async () => {
        changes.push({ ...input, interval: intervalOf(input.priceId) });
      }),
    retrieveSubscription: (subscriptionId) =>
      fakeCall("retrieveSubscription", async () => {
        const found = subscriptions.get(subscriptionId);
        if (!found) throw new Error(`no fake subscription ${subscriptionId}`);
        return found;
      }),
    retrievePayment: (paymentIntentId) =>
      fakeCall("retrievePayment", async () => {
        const found = payments.get(paymentIntentId);
        if (!found) throw new Error(`no fake payment ${paymentIntentId}`);
        const during = afterPaymentRead;
        afterPaymentRead = null;
        await during?.();
        return found;
      }),
    listSubscriptions: (customerId) =>
      fakeCall("listSubscriptions", async () =>
        [...subscriptions.values()].filter(
          (found) => found.customerId === customerId && !["canceled", "incomplete_expired"].includes(found.status),
        ),
      ),
    endSubscriptionAtPeriodEnd: (subscriptionId) =>
      fakeCall("endSubscriptionAtPeriodEnd", async () => {
        endedAtPeriodEnd.push(subscriptionId);
        patch(subscriptionId, { cancelAtPeriodEnd: true });
      }),
    cancelSubscription: (subscriptionId) =>
      fakeCall("cancelSubscription", async () => {
        canceled.push(subscriptionId);
        patch(subscriptionId, { status: "canceled" });
      }),
  };

  return {
    gateway,
    subscriptions,
    customers,
    checkouts,
    portals,
    changes,
    payments,
    endedAtPeriodEnd,
    canceled,
    holdNextPaymentRead,
    failOn,
    reset,
  };
};
