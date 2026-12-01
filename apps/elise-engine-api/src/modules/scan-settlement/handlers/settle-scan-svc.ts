import { Effect } from "effect";
import type { ScanStateValue, ScanUsage } from "@repo/contracts/elise";
import type { AppTxDbType } from "#/lib/db-connection";
import type { DbError } from "#/lib/effect-query";
import { planOfEffect } from "#/modules/billing";
import { settleCreditEffect, settlementOf } from "#/modules/credit";
import { storedStatusEffect } from "#/modules/scan-settlement/queries";
import type { ScanSettlement, SettleSource } from "#/modules/scan-settlement/types";

const chargedStatusOf = (rowStatus: ScanStateValue | null, source: SettleSource): "succeeded" | "failed" | null => {
  if (rowStatus === "stopped") return source.by === "stop" ? "failed" : null;
  if (rowStatus === "succeeded" || rowStatus === "failed") return rowStatus;
  return source.by === "stop" ? "failed" : source.status;
};

// -----
// Takes a cloud Scan's real charge from its hold, once; the Stop and
// the Workflow both settle here. The status charged is the Scan's
// stored end state, so one stored as succeeded is never charged as
// failed because a later step threw; a row that has not ended (its
// record step failed) takes the Workflow's status. A Stopped Scan is
// charged as failed by the Stop alone: a Workflow that ends after the
// Stop has no meter left and must not win with a zero charge. The
// markup is the plan's now. A succeeded Scan with no cost keeps its
// hold, because charging it nothing would give the work away.
// -----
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
      console.error(`scan ${scanId}: succeeded with no cost, so its credit hold was left in place`);
      return { settled: false, reason: "missing_cost" } as const;
    }
    const settled = yield* settleCreditEffect(db, { tenantId: accountId, scanId, chargeUsd: settlement.chargeUsd });
    return settled.settled
      ? ({ settled: true, chargeUsd: settlement.chargeUsd } as const)
      : ({ settled: false, reason: "nothing_held" } as const);
  });
