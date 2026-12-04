import {
  BILLING_NO_PLAN_MESSAGE,
  BILLING_PAST_DUE_GRACE_MS,
  BILLING_PAYMENT_FAILED_MESSAGE,
  BILLING_TRIAL_ENDED_MESSAGE,
} from "#/modules/billing/constants";
import type { PlanState, ScanBlock } from "#/modules/billing/types";

const NO_PLAN: ScanBlock = { code: "NO_ACTIVE_PLAN", message: BILLING_NO_PLAN_MESSAGE };
const TRIAL_ENDED: ScanBlock = { code: "NO_ACTIVE_PLAN", message: BILLING_TRIAL_ENDED_MESSAGE };
const PAYMENT_FAILED: ScanBlock = { code: "PAYMENT_FAILED", message: BILLING_PAYMENT_FAILED_MESSAGE };

export const scanBlockOf = (plan: PlanState | null, enforced: boolean, now: Date): ScanBlock | null => {
  if (plan === null) return enforced ? NO_PLAN : null;
  if (plan.trialEndsAt) return now < plan.trialEndsAt ? null : TRIAL_ENDED;
  switch (plan.status) {
    case "active":
      return null;
    case "past_due":
      return plan.pastDueSince !== null && now.getTime() - plan.pastDueSince.getTime() >= BILLING_PAST_DUE_GRACE_MS
        ? PAYMENT_FAILED
        : null;
    case "unpaid":
      return PAYMENT_FAILED;
    default:
      return enforced ? NO_PLAN : null;
  }
};
