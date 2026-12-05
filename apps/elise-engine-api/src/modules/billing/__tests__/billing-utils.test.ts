import { describe, expect, it } from "vitest";
import { BILLING_PAST_DUE_GRACE_MS, scanBlockOf, type PlanState } from "#/modules/billing";

const NOW = new Date("2026-11-11T12:00:00Z");
const plan = (extra: Partial<PlanState>): PlanState => ({
  planKey: "pro",
  includedCreditUsd: 49,
  keySource: "platform",
  creditMarkup: 1.5,
  creditBalanceUsd: 49,
  monthlyScanAllowance: null,
  hostedScansAllowed: true,
  maxMembers: 5,
  status: "active",
  pastDueSince: null,
  ...extra,
});
const ago = (ms: number) => new Date(NOW.getTime() - ms);

describe("scanBlockOf", () => {
  it.each([
    ["no plan and billing not enforced", null, false, null],
    ["no plan and billing enforced", null, true, "NO_ACTIVE_PLAN"],
    ["an active plan", plan({}), true, null],
    ["a canceled plan and billing enforced", plan({ status: "canceled" }), true, "NO_ACTIVE_PLAN"],
    ["a canceled plan and billing not enforced", plan({ status: "canceled" }), false, null],
    ["an incomplete plan and billing enforced", plan({ status: "incomplete" }), true, "NO_ACTIVE_PLAN"],
    ["an incomplete plan and billing not enforced", plan({ status: "incomplete" }), false, null],
    ["an unpaid plan", plan({ status: "unpaid" }), true, "PAYMENT_FAILED"],
    [
      "a past due plan one second inside the grace period",
      plan({ status: "past_due", pastDueSince: ago(BILLING_PAST_DUE_GRACE_MS - 1000) }),
      true,
      null,
    ],
    [
      "a past due plan exactly at the end of the grace period",
      plan({ status: "past_due", pastDueSince: ago(BILLING_PAST_DUE_GRACE_MS) }),
      true,
      "PAYMENT_FAILED",
    ],
    ["a past due plan with no start date", plan({ status: "past_due" }), true, null],
  ])("for %s the block is %s", (_name, subject, enforced, code) => {
    expect(scanBlockOf(subject, enforced, NOW)?.code ?? null).toBe(code);
  });
});
