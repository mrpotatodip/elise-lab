import type { BillingIntervalValue } from "@repo/contracts/elise";

// -----
// A Stripe subscription as the engine needs it, read fresh from
// Stripe on every webhook. status is Stripe's own word; the
// webhook maps it. accountId is the Account the checkout stamped
// into the subscription's metadata, null if it has none.
// -----
export type StripeSubscription = {
  id: string;
  customerId: string;
  status: string;
  priceId: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  accountId: string | null;
};

// -----
// lifetimePlanId makes the checkout one payment for a Lifetime of
// that Plan; without it the checkout starts a Subscription.
// -----
export type CheckoutInput = {
  customerId: string;
  accountId: string;
  priceId: string;
  lifetimePlanId?: string;
  successUrl: string;
  cancelUrl: string;
};

// -----
// A PaymentIntent as the engine needs it, read fresh from Stripe.
// lifetimePlanId is what the checkout stamped on it, null for any
// other payment. refunded is true only for a full refund.
// -----
export type StripePayment = {
  id: string;
  status: string;
  customerId: string | null;
  accountId: string | null;
  lifetimePlanId: string | null;
  refunded: boolean;
  disputeStatuses: string[];
};

export type RenewingSubscription = Pick<StripeSubscription, "id" | "status" | "cancelAtPeriodEnd">;

export type LifetimePayment = {
  paymentIntentId: string;
  tenantId: string;
  planId: string;
  stripeCustomerId: string;
};

// -----
// How many of the Account's Lifetime payments still stand, and
// whether this write recorded a purchase for the first time.
// -----
export type LifetimeStanding = { payments: number; firstRecord: boolean };

export type PricedPlan = { id: string; interval: BillingIntervalValue };

// -----
// The only door to Stripe. The real one calls Stripe's REST API
// with the Worker's secret key; the tests pass an in-memory one.
// -----
export type StripeGateway = {
  findCustomer: (input: { accountId: string }) => Promise<{ id: string } | null>;
  createCustomer: (input: { name: string; email: string | null; accountId: string }) => Promise<{ id: string }>;
  createCheckoutSession: (input: CheckoutInput) => Promise<{ url: string }>;
  createPortalSession: (input: { customerId: string; returnUrl: string }) => Promise<{ url: string }>;
  changeSubscriptionPrice: (input: { subscriptionId: string; priceId: string }) => Promise<void>;
  retrieveSubscription: (subscriptionId: string) => Promise<StripeSubscription>;
  retrievePayment: (paymentIntentId: string) => Promise<StripePayment>;
  listSubscriptions: (customerId: string) => Promise<RenewingSubscription[]>;
  endSubscriptionAtPeriodEnd: (subscriptionId: string) => Promise<void>;
  cancelSubscription: (subscriptionId: string) => Promise<void>;
};
