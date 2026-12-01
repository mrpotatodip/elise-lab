import type { Settlement, SettlementInput } from "#/modules/credit/types";

export const roundUsd = (usd: number): number => Math.round(usd * 10_000) / 10_000;

export const chargeOf = (costUsd: number, markup: number): number => roundUsd(costUsd * markup);
export const holdOf = (maxBudgetUsd: number, markup: number): number => roundUsd(maxBudgetUsd * markup);

export const renewalGrantOf = (balanceUsd: number, grantUsd: number, capUsd: number | null): number =>
  capUsd === null ? grantUsd : roundUsd(Math.max(0, Math.min(grantUsd, capUsd - balanceUsd)));

export const settlementOf = ({ status, costUsd, markup }: SettlementInput): Settlement => {
  if (costUsd !== null) return { ok: true, chargeUsd: chargeOf(costUsd, markup) };
  return status === "failed" ? { ok: true, chargeUsd: 0 } : { ok: false, reason: "missing_cost" };
};
