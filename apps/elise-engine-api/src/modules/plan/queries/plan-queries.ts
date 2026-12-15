import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { PlanDetails, PlanOffer } from "@repo/contracts/elise";
import {
  authUser,
  partyRoles,
  platformMasterPlans,
  tenants,
  tenantSubscriptions,
  tenantTeamInvites,
} from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import { accountOwnerEffect } from "#/modules/account-owner";
import type { BillingContext, PlanByKey } from "#/modules/plan/types";
import { freeScansEffect, isOnFree } from "#/modules/billing";
import type { Bindings } from "#/types/variables";
import { monthSpendEffect, monthStartOf } from "#/modules/usage";

export const offeredPlansEffect = (db: AppDbType): Effect.Effect<PlanOffer[], DbError> =>
  Effect.tryPromise({
    try: async () => {
      const rows = await db
        .select({
          key: platformMasterPlans.key,
          label: platformMasterPlans.label,
          price: platformMasterPlans.monthlyPriceUsd,
          yearlyPrice: platformMasterPlans.yearlyPriceUsd,
          yearlyPriceId: platformMasterPlans.stripeYearlyPriceId,
          lifetimePrice: platformMasterPlans.lifetimePriceUsd,
          lifetimePriceId: platformMasterPlans.stripeLifetimePriceId,
          credit: platformMasterPlans.includedCreditUsd,
          maxMembers: platformMasterPlans.maxMembers,
        })
        .from(platformMasterPlans)
        .where(eq(platformMasterPlans.enabled, true))
        .orderBy(asc(platformMasterPlans.monthlyPriceUsd));
      return rows.map((row) => ({
        key: row.key,
        label: row.label,
        monthlyPriceUsd: Number(row.price),
        yearlyPriceUsd: row.yearlyPrice !== null && row.yearlyPriceId ? Number(row.yearlyPrice) : null,
        lifetimePriceUsd: row.lifetimePrice !== null && row.lifetimePriceId ? Number(row.lifetimePrice) : null,
        includedCreditUsd: Number(row.credit),
        maxMembers: row.maxMembers,
      }));
    },
    catch: toDbError,
  });

export const planByKeyEffect = (db: AppDbType, key: string): Effect.Effect<PlanByKey | null, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [found] = await db
        .select({
          id: platformMasterPlans.id,
          key: platformMasterPlans.key,
          label: platformMasterPlans.label,
          priceId: platformMasterPlans.stripePriceId,
          yearlyPriceId: platformMasterPlans.stripeYearlyPriceId,
          lifetimePrice: platformMasterPlans.lifetimePriceUsd,
          lifetimePriceId: platformMasterPlans.stripeLifetimePriceId,
          enabled: platformMasterPlans.enabled,
          maxMembers: platformMasterPlans.maxMembers,
        })
        .from(platformMasterPlans)
        .where(eq(platformMasterPlans.key, key));
      if (!found) return null;
      const { lifetimePrice, ...plan } = found;
      return { ...plan, lifetimePriceId: lifetimePrice === null ? null : plan.lifetimePriceId };
    },
    catch: toDbError,
  });

export const seatsEffect = (
  db: AppDbType,
  tenantId: string,
  now: Date,
): Effect.Effect<{ members: number; pendingInvites: number }, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [{ members }] = await db
        .select({ members: sql<number>`count(distinct ${partyRoles.partyId})::int` })
        .from(partyRoles)
        .where(eq(partyRoles.tenantId, tenantId));
      const [{ pendingInvites }] = await db
        .select({ pendingInvites: sql<number>`count(*)::int` })
        .from(tenantTeamInvites)
        .where(
          and(
            eq(tenantTeamInvites.tenantId, tenantId),
            isNull(tenantTeamInvites.revokedAt),
            isNull(tenantTeamInvites.acceptedAt),
            gt(tenantTeamInvites.expiresAt, now),
          ),
        );
      return { members, pendingInvites };
    },
    catch: toDbError,
  });

export const billingContextEffect = (
  db: AppDbType,
  tenantId: string,
  userId: string,
): Effect.Effect<BillingContext, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [account] = await db.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId));
      const [admin] = await db.select({ email: authUser.email }).from(authUser).where(eq(authUser.id, userId));
      const [subscription] = await db
        .select({
          source: tenantSubscriptions.source,
          status: tenantSubscriptions.status,
          stripeCustomerId: tenantSubscriptions.stripeCustomerId,
          stripeSubscriptionId: tenantSubscriptions.stripeSubscriptionId,
          planId: tenantSubscriptions.planId,
          billingInterval: tenantSubscriptions.billingInterval,
        })
        .from(tenantSubscriptions)
        .where(eq(tenantSubscriptions.tenantId, tenantId));
      return { accountName: account?.name ?? "", adminEmail: admin?.email ?? null, subscription: subscription ?? null };
    },
    catch: toDbError,
  });

export const planDetailsEffect = (
  db: AppDbType,
  tenantId: string,
  now: Date,
  env: Pick<Bindings, "FREE_PLAN">,
  callerUserId?: string,
): Effect.Effect<PlanDetails, DbError> =>
  Effect.gen(function* () {
    const row = yield* Effect.tryPromise({
      try: async () => {
        const [found] = await db
          .select({
            key: platformMasterPlans.key,
            label: platformMasterPlans.label,
            price: platformMasterPlans.monthlyPriceUsd,
            yearlyPrice: platformMasterPlans.yearlyPriceUsd,
            yearlyPriceId: platformMasterPlans.stripeYearlyPriceId,
            credit: platformMasterPlans.includedCreditUsd,
            carryCap: platformMasterPlans.carryCapUsd,
            keySource: platformMasterPlans.keySource,
            allowance: platformMasterPlans.monthlyScanAllowance,
            maxMembers: platformMasterPlans.maxMembers,
            status: tenantSubscriptions.status,
            source: tenantSubscriptions.source,
            interval: tenantSubscriptions.billingInterval,
            periodEnd: tenantSubscriptions.currentPeriodEnd,
            cancelAtPeriodEnd: tenantSubscriptions.cancelAtPeriodEnd,
          })
          .from(tenantSubscriptions)
          .innerJoin(platformMasterPlans, eq(platformMasterPlans.id, tenantSubscriptions.planId))
          .where(eq(tenantSubscriptions.tenantId, tenantId));
        return found;
      },
      catch: toDbError,
    });
    const free = isOnFree(env, row ?? null) ? yield* freeScansEffect(db, tenantId, now) : null;
    const trialEndsAt = row
      ? null
      : yield* Effect.tryPromise({
          try: async () => {
            const [found] = await db
              .select({ endsAt: tenants.trialEndsAt })
              .from(tenants)
              .where(eq(tenants.id, tenantId));
            return found?.endsAt ?? null;
          },
          catch: toDbError,
        });
    const seats = yield* seatsEffect(db, tenantId, now);
    const owner = yield* accountOwnerEffect(db, tenantId, callerUserId);
    const { scans } = yield* monthSpendEffect(db, tenantId, monthStartOf(now));
    const trial = trialEndsAt
      ? { status: now < trialEndsAt ? ("active" as const) : ("used" as const), endsAt: trialEndsAt.toISOString() }
      : null;
    return {
      ...(free ? { free } : { trial }),
      plan: row
        ? {
            key: row.key,
            label: row.label,
            monthlyPriceUsd: Number(row.price),
            yearlyPriceUsd: row.yearlyPrice !== null && row.yearlyPriceId ? Number(row.yearlyPrice) : null,
            includedCreditUsd: Number(row.credit),
            carryCapUsd: row.carryCap === null ? null : Number(row.carryCap),
            keySource: row.keySource,
            scanAllowance: row.allowance,
            maxMembers: row.maxMembers,
          }
        : null,
      status: row?.status ?? null,
      source: row?.source ?? null,
      interval: row?.interval ?? null,
      currentPeriodEnd: row?.periodEnd?.toISOString() ?? null,
      cancelAtPeriodEnd: row?.cancelAtPeriodEnd ?? false,
      scans,
      seats,
      owner,
    };
  });
