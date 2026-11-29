import { CREDIT_LIFETIME_PLACES } from "@repo/contracts/elise";

// -----
// Each line ends where the support address follows as a mailto link.
// -----
export const PLAN_SUPPORT_LINE = "To change this plan or to ask for a refund, contact support at";
export const PLAN_LIFETIME_REFUND_LINE =
  "A full refund can be asked for within 14 days, and it removes access. Ask by email to";

// -----
// What a buyer reads before paying for a Lifetime (ADR 0020).
// -----
export const PLAN_LIFETIME_CONDITIONS = [
  "One payment, with no renewal.",
  "No credit for time already paid. A monthly or yearly subscription stops renewing at the end of its paid period, and one with a failed payment is cancelled at once.",
  "AI usage is not included. Scans run on your own AI subscription.",
  "It stays with this account. It cannot be transferred or resold.",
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

export const PLAN_POINTS = [
  "A flat price, with no Elise charge per scan.",
  "Scans run through a Runner on your own AI subscription.",
  "Every Runner, scan, report and finding in one dashboard.",
] as const;
