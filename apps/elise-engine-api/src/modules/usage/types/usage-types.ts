import type { PlanState } from "#/modules/billing";
import type { Bindings } from "#/types/variables";

export type MonthSpend = {
  spentUsd: number;
  platformSpentUsd: number;
  platformReservedUsd: number;
  ownKey: boolean;
  plan: PlanState | null;
  scans: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  budgetOverrideUsd: number | null;
  budgetAllowanceUsd: number | null;
};

// -----
// Service inputs
// -----
export type UsageEnv = Pick<Bindings, "MONTHLY_BUDGET_USD" | "BUDGET_ALLOWANCE_USD"> &
  Partial<Pick<Bindings, "DATA_MASTER_KEY">>;
