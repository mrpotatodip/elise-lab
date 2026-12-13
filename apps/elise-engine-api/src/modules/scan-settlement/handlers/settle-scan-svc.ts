import { Effect } from "effect";
import type { ScanStateValue, ScanUsage } from "@repo/contracts/elise";
import type { AppTxDbType } from "#/lib/db-connection";
import type { DbError } from "#/lib/effect-query";
import { log } from "#/lib/log";
import { planOfEffect } from "#/modules/billing";
import { settleCreditEffect, settlementOf } from "#/modules/credit";
import { storedStatusEffect } from "#/modules/scan-settlement/queries";
import type { ScanSettlement, SettleSource } from "#/modules/scan-settlement/types";

const chargedStatusOf = (rowStatus: ScanStateValue | null, source: SettleSource): "succeeded" | "failed" | null => {
  if (rowStatus === "stopped") return source.by === "stop" ? "failed" : null;
  if (rowStatus === "succeeded" || rowStatus === "failed") return rowStatus;
  return source.by === "stop" ? "failed" : source.status;
};

export const settleScanSvc = (
  db: AppTxDbType,
  input: { accountId: string; scanId: string; source: SettleSource; usage: ScanUsage | null },
): Effect.Effect<ScanSettlement, DbError> =>
  Effect.gen(function* () {
    const { accountId, scanId } = input;
    const status = chargedStatusOf(yield* storedStatusEffect(db, accountId, scanId), input.source);
    if (status === null) return { settled: false, reason: "left_to_stop" } as const;
    const plan = yield* planOfEffect(db, accountId);
    if (plan === null) return { settled: false, reason: "no_plan" } as const;
    const settlement = settlementOf({ status, costUsd: input.usage?.costUsd ?? null, markup: plan.creditMarkup });
    if (!settlement.ok) {
      log.error("scan settlement: succeeded with no cost, so its credit hold was left in place", { scanId, accountId });
      return { settled: false, reason: "missing_cost" } as const;
    }
    const settled = yield* settleCreditEffect(db, { tenantId: accountId, scanId, chargeUsd: settlement.chargeUsd });
    return settled.settled
      ? ({ settled: true, chargeUsd: settlement.chargeUsd } as const)
      : ({ settled: false, reason: "nothing_held" } as const);
  });
