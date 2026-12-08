import { Effect } from "effect";
import { StripeUnreachable } from "#/modules/stripe/lib";
import type { StripeGateway, StripePayment, StripeSubscription } from "#/modules/stripe/types";

const fakeCall = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new StripeUnreachable({ call: "fake Stripe", cause }) });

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
    for (const list of [customers, checkouts, portals, changes, endedAtPeriodEnd, canceled]) list.length = 0;
  };

  const gateway: StripeGateway = {
    findCustomer: ({ accountId }) =>
      fakeCall(async () => {
        const found = customers.find((customer) => customer.accountId === accountId);
        return found ? { id: found.id } : null;
      }),
    createCustomer: (input) =>
      fakeCall(async () => {
        const customer = { id: `cus_fake_${customers.length + 1}`, ...input };
        customers.push(customer);
        return { id: customer.id };
      }),
    createCheckoutSession: (input) =>
      fakeCall(async () => {
        checkouts.push({ ...input, interval: intervalOf(input.priceId) });
        return { url: `https://checkout.stripe.test/${input.customerId}` };
      }),
    createPortalSession: (input) =>
      fakeCall(async () => {
        portals.push(input);
        return { url: `https://billing.stripe.test/${input.customerId}` };
      }),
    changeSubscriptionPrice: (input) =>
      fakeCall(async () => {
        changes.push({ ...input, interval: intervalOf(input.priceId) });
      }),
    retrieveSubscription: (subscriptionId) =>
      fakeCall(async () => {
        const found = subscriptions.get(subscriptionId);
        if (!found) throw new Error(`no fake subscription ${subscriptionId}`);
        return found;
      }),
    retrievePayment: (paymentIntentId) =>
      fakeCall(async () => {
        const found = payments.get(paymentIntentId);
        if (!found) throw new Error(`no fake payment ${paymentIntentId}`);
        const during = afterPaymentRead;
        afterPaymentRead = null;
        await during?.();
        return found;
      }),
    listSubscriptions: (customerId) =>
      fakeCall(async () =>
        [...subscriptions.values()].filter(
          (found) => found.customerId === customerId && !["canceled", "incomplete_expired"].includes(found.status),
        ),
      ),
    endSubscriptionAtPeriodEnd: (subscriptionId) =>
      fakeCall(async () => {
        endedAtPeriodEnd.push(subscriptionId);
        patch(subscriptionId, { cancelAtPeriodEnd: true });
      }),
    cancelSubscription: (subscriptionId) =>
      fakeCall(async () => {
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
    reset,
  };
};
