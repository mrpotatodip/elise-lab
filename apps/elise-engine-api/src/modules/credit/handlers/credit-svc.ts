import { Effect } from "effect";
import type { CreditBalance } from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import type { DbError } from "#/lib/effect-query";
import { effectivePlanOf, freeScansEffect } from "#/modules/billing";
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
    const { onFree, plan } = effectivePlanOf(env, spend.plan);
    const balance = creditBalanceOf({ ...spend, plan });
    if (!onFree) return balance;
    return { ...balance, free: yield* freeScansEffect(db, accountId, now) };
  });
