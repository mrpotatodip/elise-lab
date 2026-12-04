import { CREDIT_LIFETIME_PLACES } from "@repo/contracts/elise";

// -----
// Each line ends where the support address follows as a mailto link.
// -----
export const PLAN_SUPPORT_LINE = "To change this plan or to ask for a refund, contact support at";
export const PLAN_LIFETIME_REFUND_LINE =
  "You can ask for a full refund within 14 days. A refund removes your access. Email";

// -----
// What a buyer reads before paying for a Lifetime (ADR 0020).
// -----
export const PLAN_LIFETIME_CONDITIONS = [
  "One payment, with no renewal.",
  "You get no credit for time already paid. A monthly or yearly subscription stops renewing at the end of its paid period. If its payment failed, we cancel it at once.",
  "AI usage is not included. Scans run on your own AI subscription.",
  "It stays with this account. You can't transfer or resell it.",
  `Limited to ${CREDIT_LIFETIME_PLACES} accounts.`,
] as const;

// -----
// After Stripe's checkout returns, the page re-reads the Plan until
// the webhook has made it active, then stops
// -----
export const PLAN_CONFIRM_POLL_MS = 3000;
export const PLAN_CONFIRM_POLL_MAX = 20;

export const PLAN_REFUND_LINE = "A refund can be asked for within 14 days of the first yearly charge.";
export const PLAN_YEARLY_BACK_LINE =
  "Going back to monthly means cancelling at the end of the year, then subscribing monthly.";

// -----
// The Plan a Free account is offered at its limit. Its key stays
// "solo"; people read it as Starter.
// -----
export const PLAN_UPGRADE_KEY = "solo";
export const PLAN_UPGRADE_LABEL = "Upgrade to Starter, $6 a month";
export const PLAN_ASK_UPGRADE_LINE = "Ask an account admin to upgrade to Starter.";

export const PLAN_POINTS = [
  "A flat price, with no Elise charge per scan.",
  "Scans run through a Runner on your own AI subscription.",
  "Every Runner, scan, report and finding in one dashboard.",
] as const;
