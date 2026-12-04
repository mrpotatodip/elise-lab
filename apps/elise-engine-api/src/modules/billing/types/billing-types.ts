import type { ScanKeySourceValue, SubscriptionStatusValue } from "@repo/contracts/elise";
import type { Bindings } from "#/types/variables";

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

export type FreeSwitch = Pick<Bindings, "FREE_PLAN">;

export type FreeUse = { monthScans: number; startsToday: number; heldByPause: boolean };

export type FreeHeld = {
  repoIds: string[];
  runnerIds: string[];
  pickedRepoId: string | null;
  pickedRunnerId: string | null;
};

export type FreeBlock = { code: "FREE_PLAN_PAUSED" | "FREE_SCAN_LIMIT" | "FREE_DAILY_START_LIMIT"; message: string };
