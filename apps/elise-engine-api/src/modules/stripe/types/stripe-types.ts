import type { BillingIntervalValue } from "@repo/contracts/elise";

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
