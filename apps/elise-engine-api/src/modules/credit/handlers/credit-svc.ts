import { Effect } from "effect";
import type { CreditBalance } from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import type { DbError } from "#/lib/effect-query";
import { freeScansEffect, isOnFree } from "#/modules/billing";
import { creditBalanceOf } from "#/modules/credit/utils";
import { monthSpendEffect, monthStartOf } from "#/modules/usage";
import type { Bindings } from "#/types/variables";

export const creditSvc = (
  db: AppDbType,
  env: Pick<Bindings, "FREE_PLAN">,
  accountId: string,
  now: Date,
): Effect.Effect<CreditBalance, DbError> =>
  Effect.gen(function* () {
    const spend = yield* monthSpendEffect(db, accountId, monthStartOf(now));
    if (!isOnFree(env, spend.plan)) return creditBalanceOf(spend);
    const free = yield* freeScansEffect(db, accountId, now);
    return { ...creditBalanceOf({ ...spend, plan: null }), free };
  });
