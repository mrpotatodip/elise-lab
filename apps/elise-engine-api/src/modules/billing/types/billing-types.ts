import type { ScanKeySourceValue, SubscriptionStatusValue } from "@repo/contracts/elise";

export type PlanState = {
  trialEndsAt?: Date;
  planKey: string;
  includedCreditUsd: number;
  keySource: ScanKeySourceValue;
  creditMarkup: number;
  creditBalanceUsd: number;
  monthlyScanAllowance: number | null;
  hostedScansAllowed: boolean;
  maxMembers: number;
  status: SubscriptionStatusValue;
  pastDueSince: Date | null;
};

export type ScanBlock = { code: "NO_ACTIVE_PLAN" | "PAYMENT_FAILED"; message: string };
