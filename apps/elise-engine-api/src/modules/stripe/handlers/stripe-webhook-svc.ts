import { Effect } from "effect";
import { z } from "zod";
import type { AppTxDbType } from "#/lib/db-connection";
import { log } from "#/lib/log";
import {
  Invalid,
  toExternalError,
  toParseError,
  type DbError,
  type ExternalError,
  type ParseError,
} from "#/lib/effect-query";
import {
  STRIPE_WEBHOOK_PAID_CHECKOUT_EVENTS,
  STRIPE_WEBHOOK_PAYMENT_EVENTS,
  STRIPE_WEBHOOK_SESSION_EVENTS,
  STRIPE_WEBHOOK_SUBSCRIPTION_EVENTS,
} from "#/modules/stripe/constants";
import {
  holdsLifetimeEffect,
  planOfPriceEffect,
  tenantExistsEffect,
  tenantOfStripeCustomerEffect,
} from "#/modules/stripe/queries";
import { StripeEventObjectSchema, StripeEventSchema, type StripeEvent } from "#/modules/stripe/schemas";
import type { StripeGateway } from "#/modules/stripe/types";
import { stopRenewalEffect, syncLifetimePaymentSvc } from "./lifetime-svc";
import { writeSubscriptionEffect } from "./subscription-svc";

export const parseStripeEventSvc = (rawBody: string): Effect.Effect<StripeEvent, Invalid> =>
  Effect.try({
    try: () => StripeEventSchema.parse(JSON.parse(rawBody)),
    catch: () => new Invalid({ message: "The event is not a Stripe event" }),
  });

export const handleStripeEventSvc = (
  db: AppTxDbType,
  stripe: StripeGateway,
  event: StripeEvent,
  now: Date,
): Effect.Effect<{ handled: boolean }, DbError | ExternalError | ParseError> =>
  Effect.gen(function* () {
    const isSubscriptionEvent = STRIPE_WEBHOOK_SUBSCRIPTION_EVENTS.includes(event.type);
    const isPaymentEvent = STRIPE_WEBHOOK_PAYMENT_EVENTS.includes(event.type);
    if (!isSubscriptionEvent && !isPaymentEvent && !STRIPE_WEBHOOK_SESSION_EVENTS.includes(event.type)) {
      return { handled: false };
    }
    const object = yield* Effect.try({
      try: () => StripeEventObjectSchema.parse(event.data.object),
      catch: toParseError,
    });
    if (isPaymentEvent || object.mode === "payment") {
      if (!object.payment_intent) return { handled: false };
      return yield* syncLifetimePaymentSvc(db, stripe, object.payment_intent, now);
    }
    const subscriptionId = isSubscriptionEvent
      ? object.id
      : (object.subscription ?? object.parent?.subscription_details?.subscription);
    if (!subscriptionId) return { handled: false };

    const subscription = yield* stripe.retrieveSubscription(subscriptionId).pipe(Effect.mapError(toExternalError));
    if (!subscription.priceId) return { handled: false };
    const plan = yield* planOfPriceEffect(db, subscription.priceId);
    if (!plan) {
      log.warn("Stripe event ignored: no plan has this stripe_price_id", {
        eventType: event.type,
        subscriptionId: subscription.id,
        priceId: subscription.priceId,
      });
      return { handled: false };
    }

    const hinted = [object.client_reference_id, subscription.accountId]
      .map((id) => z.uuid().toLowerCase().safeParse(id).data)
      .find((id) => id !== undefined);
    const hintedExists = hinted ? yield* tenantExistsEffect(db, hinted) : false;
    const tenantId = hinted && hintedExists ? hinted : yield* tenantOfStripeCustomerEffect(db, subscription.customerId);
    if (!tenantId) {
      log.warn("Stripe event ignored: no Account found for the subscription", {
        eventType: event.type,
        subscriptionId: subscription.id,
        customerId: subscription.customerId,
      });
      return { handled: false };
    }
    if (yield* holdsLifetimeEffect(db, tenantId)) {
      if (STRIPE_WEBHOOK_PAID_CHECKOUT_EVENTS.includes(event.type)) {
        log.warn("Stripe subscription paid after a lifetime purchase: refund it by hand", {
          accountId: tenantId,
          subscriptionId: subscription.id,
        });
      }
      yield* stopRenewalEffect(stripe, subscription);
      return { handled: false };
    }

    const written = yield* writeSubscriptionEffect(db, tenantId, subscription, plan, now);
    return { handled: written };
  });
