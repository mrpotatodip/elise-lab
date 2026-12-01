import { RUNNER_MAX_BUDGET_USD } from "#/modules/runners/constants";
import { SCAN_PROFILE_CAPS_USD, SCAN_PROFILES } from "#/constants";
import type { CreateScanEnv } from "#/modules/scans/types";

type BudgetCap = { ok: true; defaultUsd: number; ceilingUsd: number } | { ok: false; message: string };

export const budgetRefusalHintOf = (
  profile: (typeof SCAN_PROFILES)[number],
  leftUsd: number,
  markup: number,
): string => {
  const smaller = SCAN_PROFILES.slice(0, SCAN_PROFILES.indexOf(profile)).toReversed();
  const fits = smaller.find((name) => SCAN_PROFILE_CAPS_USD[name] * markup <= leftUsd);
  if (fits) return `The ${fits} profile would fit`;
  return `The monthly budget is too low for any profile: $${Math.max(0, leftUsd).toFixed(2)} is left`;
};

export const budgetCapOf = (
  env: Pick<CreateScanEnv, "MAX_BUDGET_FULL_USD">,
  scan: { profile: (typeof SCAN_PROFILES)[number]; onRunner: boolean },
): BudgetCap => {
  const profileCapUsd = SCAN_PROFILE_CAPS_USD[scan.profile];
  if (scan.onRunner) return { ok: true, defaultUsd: profileCapUsd, ceilingUsd: RUNNER_MAX_BUDGET_USD };
  const fullCeilingUsd = Number(env.MAX_BUDGET_FULL_USD);
  if (!(profileCapUsd <= fullCeilingUsd)) {
    return {
      ok: false,
      message: `The ${scan.profile} profile's cap of $${profileCapUsd} is above the ceiling of $${fullCeilingUsd} for full scans, so it cannot start`,
    };
  }
  return { ok: true, defaultUsd: profileCapUsd, ceilingUsd: profileCapUsd };
};
