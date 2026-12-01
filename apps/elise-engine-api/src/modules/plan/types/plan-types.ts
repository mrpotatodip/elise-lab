import type { BillingIntervalValue, SubscriptionSourceValue, SubscriptionStatusValue } from "@repo/contracts/elise";

export type BillingContext = {
  accountName: string;
  adminEmail: string | null;
  subscription: {
    source: SubscriptionSourceValue;
    status: SubscriptionStatusValue;
    stripeCustomerId: string | null;
    stripeSubscriptionId: string | null;
    planId: string;
    billingInterval: BillingIntervalValue | null;
  } | null;
};

export type PlanByKey = {
  id: string;
  key: string;
  label: string;
  priceId: string | null;
  yearlyPriceId: string | null;
  lifetimePriceId: string | null;
  enabled: boolean;
  maxMembers: number;
};
