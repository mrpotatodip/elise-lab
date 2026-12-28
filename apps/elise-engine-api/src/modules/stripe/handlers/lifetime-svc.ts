import { Effect } from "effect";
import { z } from "zod";
import { CREDIT_LIFETIME_PLACES } from "@repo/contracts/elise";
import type { AppTxDbType } from "#/lib/db-connection";
import { ExternalError, toExternalError, type DbError } from "#/lib/effect-query";
import { log } from "#/lib/log";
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
  Effect.gen(function* () {
    const { id, status, cancelAtPeriodEnd } = subscription;
    if (status === "canceled" || status === "incomplete_expired") return;
    if (status !== "active" && status !== "trialing") return yield* stripe.cancelSubscription(id);
    if (!cancelAtPeriodEnd) yield* stripe.endSubscriptionAtPeriodEnd(id);
  }).pipe(Effect.mapError(toExternalError));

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
    const live = yield* stripe.listSubscriptions(customerId).pipe(Effect.mapError(toExternalError));
    const paid = live.filter(({ status }) => status === "active" || status === "trialing");
    for (const { id } of paid) {
      const subscription = yield* stripe.retrieveSubscription(id).pipe(Effect.mapError(toExternalError));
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
    const paymentRead = stripe.retrievePayment(paymentIntentId).pipe(Effect.mapError(toExternalError));
    const payment = yield* paymentRead;
    const { lifetimePlanId, customerId } = payment;
    if (!lifetimePlanId || payment.status !== "succeeded") return { handled: false };

    const accountId = z.uuid().toLowerCase().safeParse(payment.accountId).data;
    const known =
      accountId !== undefined &&
      z.uuid().safeParse(lifetimePlanId).success &&
      (yield* tenantExistsEffect(db, accountId)) &&
      (yield* planExistsEffect(db, lifetimePlanId));
    if (!known || !customerId) {
      log.warn("Stripe lifetime payment ignored: no Account, Plan or customer for it", { paymentIntentId });
      return { handled: false };
    }

    const { payments, firstRecord } = yield* recordLifetimePaymentEffect(
      db,
      { paymentIntentId, tenantId: accountId, planId: lifetimePlanId, stripeCustomerId: customerId },
      Effect.map(paymentRead, revokedOf),
      now,
    );
    if (firstRecord) {
      const places = 1 + (yield* lifetimePlacesTakenEffect(db, accountId));
      if (places > CREDIT_LIFETIME_PLACES) {
        log.warn("Stripe lifetime purchases are over the limit", { places, accountId, paymentIntentId });
      }
    }
    if (payments > 1) {
      log.warn("Stripe lifetime paid more than once by one Account: refund the extra payment", {
        accountId,
        paymentIntentId,
      });
    }
    if (payments > 0) {
      const live = yield* stripe.listSubscriptions(customerId).pipe(Effect.mapError(toExternalError));
      yield* Effect.forEach(live, (subscription) => stopRenewalEffect(stripe, subscription), { discard: true });
    } else {
      yield* restorePaidSubscriptionEffect(db, stripe, accountId, customerId, now);
    }
    return { handled: true };
  });
