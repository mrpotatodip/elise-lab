import type { Effect } from "effect";
import type { BillingIntervalValue } from "@repo/contracts/elise";
import type { StripeBadResponse, StripeRefused, StripeTimeout, StripeUnreachable } from "#/modules/stripe/lib";

export type StripeFailure = StripeTimeout | StripeUnreachable | StripeRefused | StripeBadResponse;

export type StripeSubscription = {
  id: string;
  customerId: string;
  status: string;
  priceId: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  accountId: string | null;
};

export type CheckoutInput = {
  customerId: string;
  accountId: string;
  priceId: string;
  lifetimePlanId?: string;
  successUrl: string;
  cancelUrl: string;
};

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

export type LifetimeStanding = { payments: number; firstRecord: boolean };

export type PricedPlan = { id: string; interval: BillingIntervalValue };

export type StripeGateway = {
  findCustomer: (input: { accountId: string }) => Effect.Effect<{ id: string } | null, StripeFailure>;
  createCustomer: (input: {
    name: string;
    email: string | null;
    accountId: string;
  }) => Effect.Effect<{ id: string }, StripeFailure>;
  createCheckoutSession: (input: CheckoutInput) => Effect.Effect<{ url: string }, StripeFailure>;
  createPortalSession: (input: {
    customerId: string;
    returnUrl: string;
  }) => Effect.Effect<{ url: string }, StripeFailure>;
  changeSubscriptionPrice: (input: { subscriptionId: string; priceId: string }) => Effect.Effect<void, StripeFailure>;
  retrieveSubscription: (subscriptionId: string) => Effect.Effect<StripeSubscription, StripeFailure>;
  retrievePayment: (paymentIntentId: string) => Effect.Effect<StripePayment, StripeFailure>;
  listSubscriptions: (customerId: string) => Effect.Effect<RenewingSubscription[], StripeFailure>;
  endSubscriptionAtPeriodEnd: (subscriptionId: string) => Effect.Effect<void, StripeFailure>;
  cancelSubscription: (subscriptionId: string) => Effect.Effect<void, StripeFailure>;
};
