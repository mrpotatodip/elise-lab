import { and, eq, isNotNull, isNull, notExists } from "drizzle-orm";
import { Effect } from "effect";
import { platformMasterPlans, tenants, tenantSubscriptions } from "@repo/db-elise";
import { BILLING_TRIAL_MS } from "#/modules/billing/constants";
import { TRIAL_PLAN_KEY } from "#/lib/trial-plan";
import type { AppDbType } from "#/lib/db-connection";
import { balanceEffect } from "#/modules/credit";
import { toDbError, type DbError } from "#/lib/effect-query";
import type { PlanState } from "#/modules/billing/types";

const planLimits = {
  key: platformMasterPlans.key,
  credit: platformMasterPlans.includedCreditUsd,
  keySource: platformMasterPlans.keySource,
  markup: platformMasterPlans.creditMarkup,
  allowance: platformMasterPlans.monthlyScanAllowance,
  hostedScansAllowed: platformMasterPlans.hostedScansAllowed,
  maxMembers: platformMasterPlans.maxMembers,
};

const trialRowEffect = (db: AppDbType, tenantId: string) =>
  Effect.tryPromise({
    try: async () => {
      const [found] = await db
        .select({ ...planLimits, trialEndsAt: tenants.trialEndsAt })
        .from(platformMasterPlans)
        .innerJoin(tenants, and(eq(tenants.id, tenantId), isNotNull(tenants.trialEndsAt)))
        .where(eq(platformMasterPlans.key, TRIAL_PLAN_KEY));
      if (!found?.trialEndsAt) return undefined;
      return { ...found, trialEndsAt: found.trialEndsAt, status: "active" as const, pastDueSince: null };
    },
    catch: toDbError,
  });

// -----
// The plan of an Account, or null when it has none, with the
// Account's credit balance as it stands. A Subscription row of
// any status wins over the Trial, running or used up, so buying
// replaces it. startTrialEffect below is one conditional UPDATE,
// so two Scan requests at once start one Trial.
// -----
export const planOfEffect = (db: AppDbType, tenantId: string): Effect.Effect<PlanState | null, DbError> =>
  Effect.gen(function* () {
    const subscribed = yield* Effect.tryPromise({
      try: async () => {
        const [found] = await db
          .select({
            ...planLimits,
            status: tenantSubscriptions.status,
            pastDueSince: tenantSubscriptions.pastDueSince,
          })
          .from(tenantSubscriptions)
          .innerJoin(platformMasterPlans, eq(platformMasterPlans.id, tenantSubscriptions.planId))
          .where(eq(tenantSubscriptions.tenantId, tenantId));
        return found;
      },
      catch: toDbError,
    });
    const row = subscribed ? { ...subscribed, trialEndsAt: undefined } : yield* trialRowEffect(db, tenantId);
    if (!row) return null;
    const creditBalanceUsd = yield* balanceEffect(db, tenantId);
    return {
      planKey: row.key,
      includedCreditUsd: Number(row.credit),
      keySource: row.keySource,
      creditMarkup: Number(row.markup),
      creditBalanceUsd,
      monthlyScanAllowance: row.allowance,
      hostedScansAllowed: row.hostedScansAllowed,
      maxMembers: row.maxMembers,
      status: row.status,
      pastDueSince: row.pastDueSince,
      trialEndsAt: row.trialEndsAt,
    };
  });

export const startTrialEffect = (
  db: AppDbType,
  tenantId: string,
  now: Date,
): Effect.Effect<PlanState | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(tenants)
        .set({ trialEndsAt: new Date(now.getTime() + BILLING_TRIAL_MS) })
        .where(
          and(
            eq(tenants.id, tenantId),
            isNull(tenants.trialEndsAt),
            notExists(
              db
                .select({ tenantId: tenantSubscriptions.tenantId })
                .from(tenantSubscriptions)
                .where(eq(tenantSubscriptions.tenantId, tenantId)),
            ),
          ),
        ),
    catch: toDbError,
  }).pipe(Effect.andThen(planOfEffect(db, tenantId)));
