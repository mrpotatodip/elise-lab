import type { FreeScans } from "@repo/contracts/elise";
import {
  BILLING_FREE_DAILY_START_LIMIT_MESSAGE,
  BILLING_FREE_PAUSED_MESSAGE,
  BILLING_FREE_SCAN_LIMIT_MESSAGE,
  BILLING_FREE_SCANS_A_MONTH,
  BILLING_FREE_STARTS_A_DAY,
} from "#/modules/billing/constants";
import type { FreeBlock, FreeUse, PlanState } from "#/modules/billing/types";
import type { Bindings } from "#/types/variables";

export const isOnFree = (
  env: Pick<Bindings, "FREE_PLAN">,
  plan: Pick<PlanState, "status" | "trialEndsAt"> | null,
): boolean =>
  env.FREE_PLAN === "true" &&
  (plan === null || plan.trialEndsAt !== undefined || plan.status === "canceled" || plan.status === "incomplete");

export const freeWindowOf = (now: Date) => {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  return {
    monthStart: new Date(Date.UTC(year, month, 1)),
    dayStart: new Date(Date.UTC(year, month, now.getUTCDate())),
    resetsAt: new Date(Date.UTC(year, month + 1, 1)),
  };
};

export const freeScansOf = (use: FreeUse, now: Date): FreeScans => ({
  scanLimit: BILLING_FREE_SCANS_A_MONTH,
  scansLeft: Math.max(0, BILLING_FREE_SCANS_A_MONTH - use.monthScans),
  resetsAt: freeWindowOf(now).resetsAt.toISOString(),
  ...(use.heldByPause && { paused: true }),
});

export const freeBlockOf = (use: FreeUse): FreeBlock | null => {
  if (use.heldByPause) return { code: "FREE_PLAN_PAUSED", message: BILLING_FREE_PAUSED_MESSAGE };
  if (use.monthScans >= BILLING_FREE_SCANS_A_MONTH)
    return { code: "FREE_SCAN_LIMIT", message: BILLING_FREE_SCAN_LIMIT_MESSAGE };
  if (use.startsToday >= BILLING_FREE_STARTS_A_DAY)
    return { code: "FREE_DAILY_START_LIMIT", message: BILLING_FREE_DAILY_START_LIMIT_MESSAGE };
  return null;
};
