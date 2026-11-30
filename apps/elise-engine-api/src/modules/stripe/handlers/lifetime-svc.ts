import { Effect } from "effect";
import { z } from "zod";
import { CREDIT_LIFETIME_PLACES } from "@repo/contracts/elise";
import type { AppTxDbType } from "#/lib/db-connection";
import { ExternalError, toExternalError, type DbError } from "#/lib/effect-query";
import { STRIPE_BLOCKING_DISPUTE_STATUSES } from "#/modules/stripe/constants";
import {
  lifetimePlacesTakenEffect,
  planExistsEffect,
  planOfPriceEffect,
  recordLifetimePaymentEffect,
  tenantExistsEffect,
} from "#/modules/stripe/queries";
import type { RenewingSubscription, StripeGateway, StripePayment } from "#/modules/stripe/types";
import { writeSubscriptionEffect } from "./subscription-svc";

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

const revokedOf = ({ refunded, disputeStatuses }: StripePayment) =>
  refunded || disputeStatuses.some((status) => STRIPE_BLOCKING_DISPUTE_STATUSES.includes(status));

const restorePaidSubscriptionEffect = (
  db: AppTxDbType,
  stripe: StripeGateway,
  accountId: string,
  customerId: string,
  now: Date,
): Effect.Effect<void, DbError | ExternalError> =>
  Effect.gen(function* () {
    const live = yield* Effect.tryPromise({
      try: () => stripe.listSubscriptions(customerId),
      catch: toExternalError,
    });
    const paid = live.filter(({ status }) => status === "active" || status === "trialing");
    for (const { id } of paid) {
      const subscription = yield* Effect.tryPromise({
        try: () => stripe.retrieveSubscription(id),
        catch: toExternalError,
      });
      const plan = subscription.priceId ? yield* planOfPriceEffect(db, subscription.priceId) : null;
      if (plan) yield* writeSubscriptionEffect(db, accountId, subscription, plan, now);
    }
  });

export const syncLifetimePaymentSvc = (
  db: AppTxDbType,
  stripe: StripeGateway,
  paymentIntentId: string,
  now: Date,
): Effect.Effect<{ handled: boolean }, DbError | ExternalError> =>
  Effect.gen(function* () {
    const readPayment = () => stripe.retrievePayment(paymentIntentId);
    const payment = yield* Effect.tryPromise({ try: readPayment, catch: toExternalError });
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

    const { payments, firstRecord } = yield* recordLifetimePaymentEffect(
      db,
      { paymentIntentId, tenantId: accountId, planId: lifetimePlanId, stripeCustomerId: customerId },
      () =>
        readPayment().then(revokedOf, (cause) => {
          throw new ExternalError({ cause });
        }),
      now,
    );
    if (firstRecord) {
      const places = 1 + (yield* lifetimePlacesTakenEffect(db, accountId));
      if (places > CREDIT_LIFETIME_PLACES) {
        console.warn("Stripe lifetime purchases are over the limit", { places, accountId, paymentIntentId });
      }
    }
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
    } else {
      yield* restorePaidSubscriptionEffect(db, stripe, accountId, customerId, now);
    }
    return { handled: true };
  });
