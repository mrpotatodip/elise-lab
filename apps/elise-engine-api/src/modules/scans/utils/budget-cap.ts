import { RUNNER_MAX_BUDGET_USD } from "#/modules/runners/constants";
import { SCAN_CAP_USD } from "#/constants";
import type { CreateScanEnv } from "#/modules/scans/types";

type BudgetCap = { ok: true; defaultUsd: number; ceilingUsd: number } | { ok: false; message: string };

export const budgetRefusalHintOf = (leftUsd: number): string =>
  `The monthly budget is too low for a Scan: $${Math.max(0, leftUsd).toFixed(2)} is left`;

export const budgetCapOf = (
  env: Pick<CreateScanEnv, "MAX_BUDGET_FULL_USD">,
  scan: { onRunner: boolean },
): BudgetCap => {
  if (scan.onRunner) return { ok: true, defaultUsd: SCAN_CAP_USD, ceilingUsd: RUNNER_MAX_BUDGET_USD };
  const fullCeilingUsd = Number(env.MAX_BUDGET_FULL_USD);
  if (!(SCAN_CAP_USD <= fullCeilingUsd)) {
    return {
      ok: false,
      message: `A Scan's cap of $${SCAN_CAP_USD} is above the ceiling of $${fullCeilingUsd} for full scans, so it cannot start`,
    };
  }
  return { ok: true, defaultUsd: SCAN_CAP_USD, ceilingUsd: SCAN_CAP_USD };
};
