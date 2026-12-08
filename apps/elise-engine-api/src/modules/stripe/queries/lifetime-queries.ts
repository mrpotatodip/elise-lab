import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { Effect } from "effect";
import { platformMasterPlans, tenantLifetimePurchases, tenants, tenantSubscriptions } from "@repo/db-elise/schema";
import type { AppDbType, AppTxDbType } from "#/lib/db-connection";
import { effectInCallback, toDbError, type DbError, type ExternalError } from "#/lib/effect-query";
import type { LifetimePayment, LifetimeStanding } from "#/modules/stripe/types";

export const lifetimePlacesTakenEffect = (db: AppDbType, tenantId: string): Effect.Effect<number, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [{ taken }] = await db
        .select({ taken: sql<number>`count(distinct ${tenantLifetimePurchases.tenantId})::int` })
        .from(tenantLifetimePurchases)
        .where(and(isNull(tenantLifetimePurchases.revokedAt), ne(tenantLifetimePurchases.tenantId, tenantId)));
      return taken;
    },
    catch: toDbError,
  });

export const holdsLifetimeEffect = (db: AppDbType, tenantId: string): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [found] = await db
        .select({ id: tenantLifetimePurchases.paymentIntentId })
        .from(tenantLifetimePurchases)
        .where(and(eq(tenantLifetimePurchases.tenantId, tenantId), isNull(tenantLifetimePurchases.revokedAt)))
        .limit(1);
      return found !== undefined;
    },
    catch: toDbError,
  });

export const planExistsEffect = (db: AppDbType, planId: string): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [found] = await db
        .select({ id: platformMasterPlans.id })
        .from(platformMasterPlans)
        .where(eq(platformMasterPlans.id, planId));
      return found !== undefined;
    },
    catch: toDbError,
  });

export const recordLifetimePaymentEffect = (
  db: AppTxDbType,
  payment: LifetimePayment,
  readRevoked: Effect.Effect<boolean, ExternalError>,
  now: Date,
): Effect.Effect<LifetimeStanding, DbError | ExternalError> =>
  effectInCallback<AppDbType, LifetimeStanding, DbError | ExternalError>(
    (callback) => db.transaction(callback),
    (tx) =>
      Effect.gen(function* () {
        const { paymentIntentId, tenantId, planId, stripeCustomerId } = payment;
        yield* Effect.tryPromise({
          try: () => tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId)).for("no key update"),
          catch: toDbError,
        });
        const revoked = yield* readRevoked;
        return yield* Effect.tryPromise({
          try: async () => {
            const [recorded] = await tx
              .select({ id: tenantLifetimePurchases.paymentIntentId })
              .from(tenantLifetimePurchases)
              .where(eq(tenantLifetimePurchases.paymentIntentId, paymentIntentId));
            const firstRecord = !recorded && !revoked;
            await tx
              .insert(tenantLifetimePurchases)
              .values({ paymentIntentId, tenantId, planId, revokedAt: revoked ? now : null })
              .onConflictDoUpdate({
                target: tenantLifetimePurchases.paymentIntentId,
                set: {
                  revokedAt: revoked
                    ? sql`coalesce(${tenantLifetimePurchases.revokedAt}, ${now.toISOString()}::timestamptz)`
                    : null,
                  updatedAt: now,
                },
              });
            const standing = await tx
              .select({ planId: tenantLifetimePurchases.planId })
              .from(tenantLifetimePurchases)
              .innerJoin(platformMasterPlans, eq(platformMasterPlans.id, tenantLifetimePurchases.planId))
              .where(and(eq(tenantLifetimePurchases.tenantId, tenantId), isNull(tenantLifetimePurchases.revokedAt)))
              .orderBy(desc(platformMasterPlans.maxMembers), asc(tenantLifetimePurchases.createdAt));
            const [best] = standing;
            if (!best) {
              await tx
                .update(tenantSubscriptions)
                .set({ status: "canceled", updatedAt: now })
                .where(
                  and(eq(tenantSubscriptions.tenantId, tenantId), eq(tenantSubscriptions.billingInterval, "lifetime")),
                );
              return { payments: 0, firstRecord };
            }
            const row = {
              planId: best.planId,
              status: "active" as const,
              source: "stripe" as const,
              billingInterval: "lifetime" as const,
              stripeCustomerId,
              stripeSubscriptionId: null,
              currentPeriodEnd: null,
              cancelAtPeriodEnd: false,
              pastDueSince: null,
              updatedAt: now,
            };
            await tx
              .insert(tenantSubscriptions)
              .values({ tenantId, ...row })
              .onConflictDoUpdate({ target: tenantSubscriptions.tenantId, set: row });
            return { payments: standing.length, firstRecord };
          },
          catch: toDbError,
        });
      }),
  );
