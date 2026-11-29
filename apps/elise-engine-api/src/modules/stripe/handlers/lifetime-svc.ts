import { Effect } from "effect";
import { z } from "zod";
import type { AppTxDbType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { STRIPE_BLOCKING_DISPUTE_STATUSES } from "#/modules/stripe/constants";
import { planExistsEffect, recordLifetimePaymentEffect, tenantExistsEffect } from "#/modules/stripe/queries";
import type { RenewingSubscription, StripeGateway } from "#/modules/stripe/types";

export const stopRenewalEffect = (
  stripe: StripeGateway,
  subscription: RenewingSubscription,
): Effect.Effect<void, ExternalError> =>
  Effect.tryPromise({
    try: async () => {
      const { id, status, cancelAtPeriodEnd } = subscription;
      if (status === "canceled" || status === "incomplete_expired") return;
      if (status !== "active" && status !== "trialing") return stripe.cancelSubscription(id);
      if (!cancelAtPeriodEnd) await stripe.endSubscriptionAtPeriodEnd(id);
    },
    catch: toExternalError,
  });

export const syncLifetimePaymentSvc = (
  db: AppTxDbType,
  stripe: StripeGateway,
  paymentIntentId: string,
  now: Date,
): Effect.Effect<{ handled: boolean }, DbError | ExternalError> =>
  Effect.gen(function* () {
    const payment = yield* Effect.tryPromise({
      try: () => stripe.retrievePayment(paymentIntentId),
      catch: toExternalError,
    });
    const { lifetimePlanId, customerId } = payment;
    if (!lifetimePlanId || payment.status !== "succeeded") return { handled: false };

    const accountId = z.uuid().safeParse(payment.accountId).data;
    const known =
      accountId !== undefined &&
      z.uuid().safeParse(lifetimePlanId).success &&
      (yield* tenantExistsEffect(db, accountId)) &&
      (yield* planExistsEffect(db, lifetimePlanId));
    if (!known || !customerId) {
      console.warn("Stripe lifetime payment ignored: no Account, Plan or customer for it", { paymentIntentId });
      return { handled: false };
    }

    const revoked =
      payment.refunded || payment.disputeStatuses.some((status) => STRIPE_BLOCKING_DISPUTE_STATUSES.includes(status));
    const { payments } = yield* recordLifetimePaymentEffect(
      db,
      { paymentIntentId, tenantId: accountId, planId: lifetimePlanId, stripeCustomerId: customerId, revoked },
      now,
    );
    if (payments > 1) {
      console.warn("Stripe lifetime paid more than once by one Account: refund the extra payment", {
        accountId,
        paymentIntentId,
      });
    }
    if (payments > 0) {
      const live = yield* Effect.tryPromise({
        try: () => stripe.listSubscriptions(customerId),
        catch: toExternalError,
      });
      yield* Effect.forEach(live, (subscription) => stopRenewalEffect(stripe, subscription), { discard: true });
    }
    return { handled: true };
  });
