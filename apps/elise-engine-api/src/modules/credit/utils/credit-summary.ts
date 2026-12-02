import type { CreditBalance, ScanProfileCap } from "@repo/contracts/elise";
import { SCAN_PROFILES, SCAN_PROFILE_CAPS_USD } from "#/constants";
import type { PlanState } from "#/modules/billing";
import { holdOf } from "./credit-utils";

export const profileCapsOf = (plan: PlanState | null): ScanProfileCap[] =>
  SCAN_PROFILES.map((profile) => ({
    profile,
    capUsd: SCAN_PROFILE_CAPS_USD[profile],
    holdUsd: plan?.keySource === "platform" ? holdOf(SCAN_PROFILE_CAPS_USD[profile], plan.creditMarkup) : null,
  }));

export const creditBalanceOf = (spend: { plan: PlanState | null; scans: number }): CreditBalance => {
  const { plan, scans } = spend;
  const profiles = profileCapsOf(plan);
  if (plan === null)
    return { planKey: null, keySource: null, balanceUsd: 0, monthlyCreditUsd: 0, scans, scanAllowance: null, profiles };
  return {
    planKey: plan.planKey,
    keySource: plan.keySource,
    balanceUsd: plan.creditBalanceUsd,
    monthlyCreditUsd: plan.includedCreditUsd,
    scans,
    scanAllowance: plan.monthlyScanAllowance,
    profiles,
  };
};
