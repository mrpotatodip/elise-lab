import type { Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import type { DbError } from "#/lib/effect-query";
import { upsertStripeSubscriptionEffect } from "#/modules/stripe/queries";
import type { PricedPlan, StripeSubscription } from "#/modules/stripe/types";
import { subscriptionStatusOf } from "#/modules/stripe/utils";

export const writeSubscriptionEffect = (
  db: AppDbType,
  tenantId: string,
  subscription: StripeSubscription,
  plan: PricedPlan,
  now: Date,
): Effect.Effect<boolean, DbError> =>
  upsertStripeSubscriptionEffect(
    db,
    {
      tenantId,
      planId: plan.id,
      billingInterval: plan.interval,
      status: subscriptionStatusOf(subscription.status),
      stripeCustomerId: subscription.customerId,
      stripeSubscriptionId: subscription.id,
      currentPeriodEnd: subscription.currentPeriodEnd,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    },
    now,
  );
