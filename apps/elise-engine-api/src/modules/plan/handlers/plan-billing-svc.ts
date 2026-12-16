import { Effect } from "effect";
import {
  CREDIT_LIFETIME_PLACES,
  type BillingIntervalValue,
  type PlanChangeResult,
  type PlanSessionUrl,
  type RecurringBillingIntervalValue,
} from "@repo/contracts/elise";
import type { AppDbType, PoolDbType } from "#/lib/db-connection";
import {
  Conflict,
  Forbidden,
  Invalid,
  NotFound,
  toExternalError,
  type DbError,
  type ExternalError,
} from "#/lib/effect-query";
import { requireAccountOwnerEffect } from "#/modules/account-owner";
import type { TenantEffect } from "#/lib/tenant-effect";
import {
  PLAN_LIFETIME_HOLDER_MESSAGE,
  PLAN_LIFETIME_SOLD_OUT_MESSAGE,
  planNoLifetimePriceMessage,
  planNoPriceMessage,
  planNoYearlyPriceMessage,
} from "#/modules/plan/constants";
import { billingContextEffect, planByKeyEffect, seatsEffect } from "#/modules/plan/queries";
import type { BillingContext, PlanByKey } from "#/modules/plan/types";
import { lifetimePlacesTakenEffect } from "#/modules/stripe";
import type { StripeGateway } from "#/modules/stripe/types";

const planPageUrl = (dashboardUrl: string, query = ""): string =>
  `${dashboardUrl.replace(/\/+$/, "")}/settings/plan${query}`;

const offeredPlanEffect = (
  db: AppDbType,
  planKey: string,
  interval: BillingIntervalValue,
): Effect.Effect<PlanByKey & { priceId: string }, DbError | Invalid> =>
  Effect.gen(function* () {
    const plan = yield* planByKeyEffect(db, planKey);
    if (!plan || !plan.enabled)
      return yield* Effect.fail(new Invalid({ message: `The plan "${planKey}" is not offered` }));
    const prices = {
      month: [plan.priceId, planNoPriceMessage],
      year: [plan.yearlyPriceId, planNoYearlyPriceMessage],
      lifetime: [plan.lifetimePriceId, planNoLifetimePriceMessage],
    } as const satisfies Record<BillingIntervalValue, readonly [string | null, (label: string) => string]>;
    const [priceId, missing] = prices[interval];
    if (!priceId) return yield* Effect.fail(new Invalid({ message: missing(plan.label) }));
    return { ...plan, priceId };
  });

const noLifetimeEffect = (subscription: BillingContext["subscription"]): Effect.Effect<void, Conflict> =>
  subscription?.billingInterval === "lifetime" && subscription.status === "active"
    ? Effect.fail(new Conflict({ message: PLAN_LIFETIME_HOLDER_MESSAGE }))
    : Effect.void;

const seatCapEffect = (
  db: AppDbType,
  accountId: string,
  target: PlanByKey,
  now: Date,
): Effect.Effect<void, DbError | Conflict> =>
  Effect.gen(function* () {
    const { members, pendingInvites } = yield* seatsEffect(db, accountId, now);
    if (members + pendingInvites > target.maxMembers) {
      return yield* Effect.fail(
        new Conflict({
          message: `This account has ${members} ${members === 1 ? "person" : "people"} and ${pendingInvites} pending ${pendingInvites === 1 ? "invite" : "invites"}, and ${target.label} holds ${target.maxMembers}. Remove members or revoke invites first.`,
        }),
      );
    }
  });

export const startPlanCheckoutSvc = (
  db: AppDbType,
  stripe: StripeGateway,
  dashboardUrl: string,
  accountId: string,
  userId: string,
  planKey: string,
  interval: BillingIntervalValue,
  lifetimePlacesTaken: number,
  now: Date,
): Effect.Effect<PlanSessionUrl, DbError | Conflict | Forbidden | Invalid | ExternalError> =>
  Effect.gen(function* () {
    yield* requireAccountOwnerEffect(db, accountId, userId);
    const context = yield* billingContextEffect(db, accountId, userId);
    const { subscription } = context;
    yield* noLifetimeEffect(subscription);
    const lifetime = interval === "lifetime";
    if (
      !lifetime &&
      subscription?.source === "stripe" &&
      (subscription.status === "active" || subscription.status === "past_due")
    ) {
      return yield* Effect.fail(
        new Conflict({ message: "This account already has a subscription. Manage it in the billing portal." }),
      );
    }
    const target = yield* offeredPlanEffect(db, planKey, interval);
    if (lifetime && lifetimePlacesTaken >= CREDIT_LIFETIME_PLACES) {
      return yield* Effect.fail(new Conflict({ message: PLAN_LIFETIME_SOLD_OUT_MESSAGE }));
    }
    yield* seatCapEffect(db, accountId, target, now);
    const { priceId } = target;
    const known =
      subscription?.stripeCustomerId ??
      (yield* stripe.findCustomer({ accountId }).pipe(Effect.mapError(toExternalError)))?.id;
    const customerId =
      known ??
      (yield* stripe
        .createCustomer({ name: context.accountName, email: context.adminEmail, accountId })
        .pipe(Effect.mapError(toExternalError))).id;
    return yield* stripe
      .createCheckoutSession({
        customerId,
        accountId,
        priceId,
        lifetimePlanId: lifetime ? target.id : undefined,
        successUrl: planPageUrl(dashboardUrl, "?checkout=success"),
        cancelUrl: planPageUrl(dashboardUrl, "?checkout=cancelled"),
      })
      .pipe(Effect.mapError(toExternalError));
  });

export const checkoutPlanSvc = (
  tenant: TenantEffect,
  owner: TenantEffect<PoolDbType>,
  stripe: StripeGateway,
  dashboardUrl: string,
  accountId: string,
  userId: string,
  planKey: string,
  interval: BillingIntervalValue,
  now: Date,
): Effect.Effect<PlanSessionUrl, DbError | Conflict | Forbidden | Invalid | ExternalError> =>
  Effect.gen(function* () {
    const taken = interval === "lifetime" ? yield* owner((db) => lifetimePlacesTakenEffect(db, accountId)) : 0;
    return yield* tenant((db) =>
      startPlanCheckoutSvc(db, stripe, dashboardUrl, accountId, userId, planKey, interval, taken, now),
    );
  });

export const changePlanSvc = (
  db: AppDbType,
  stripe: StripeGateway,
  accountId: string,
  userId: string,
  planKey: string,
  interval: RecurringBillingIntervalValue | undefined,
  now: Date,
): Effect.Effect<PlanChangeResult, DbError | Conflict | Forbidden | Invalid | ExternalError> =>
  Effect.gen(function* () {
    yield* requireAccountOwnerEffect(db, accountId, userId);
    const { subscription } = yield* billingContextEffect(db, accountId, userId);
    yield* noLifetimeEffect(subscription);
    if (subscription?.source !== "stripe" || subscription.status !== "active" || !subscription.stripeSubscriptionId) {
      return yield* Effect.fail(
        new Conflict({ message: "Only an account with an active Stripe subscription can change plan." }),
      );
    }
    const current = subscription.billingInterval ?? "month";
    const requested = interval ?? current;
    const target = yield* offeredPlanEffect(db, planKey, requested);
    const samePlan = target.id === subscription.planId;
    if (samePlan && requested === current) {
      return yield* Effect.fail(
        new Conflict({
          message: `This account is already on the ${target.label} plan, billed ${current === "year" ? "yearly" : "monthly"}.`,
        }),
      );
    }
    if (requested === "month" && current === "year") {
      return yield* Effect.fail(
        new Conflict({
          message:
            "A yearly subscription cannot switch to monthly. Cancel it in the billing portal, and subscribe monthly when the paid year ends.",
        }),
      );
    }
    if (requested !== current && !samePlan) {
      return yield* Effect.fail(
        new Conflict({ message: "Change the plan or the billing interval, not both at once." }),
      );
    }
    if (!samePlan) yield* seatCapEffect(db, accountId, target, now);
    const subscriptionId = subscription.stripeSubscriptionId;
    yield* stripe
      .changeSubscriptionPrice({ subscriptionId, priceId: target.priceId })
      .pipe(Effect.mapError(toExternalError));
    return { planKey: target.key };
  });

export const openBillingPortalSvc = (
  db: AppDbType,
  stripe: StripeGateway,
  dashboardUrl: string,
  accountId: string,
  userId: string,
): Effect.Effect<PlanSessionUrl, DbError | Forbidden | NotFound | ExternalError> =>
  Effect.gen(function* () {
    yield* requireAccountOwnerEffect(db, accountId, userId);
    const { subscription } = yield* billingContextEffect(db, accountId, userId);
    const customerId = subscription?.stripeCustomerId;
    if (!customerId) return yield* Effect.fail(new NotFound({ message: "This account has no billing record yet" }));
    return yield* stripe
      .createPortalSession({ customerId, returnUrl: planPageUrl(dashboardUrl) })
      .pipe(Effect.mapError(toExternalError));
  });
