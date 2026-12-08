import { Effect } from "effect";
import { z } from "zod";
import {
  STRIPE_API_BASE_URL,
  STRIPE_API_VERSION,
  STRIPE_LIFETIME_SESSION_SECONDS,
  STRIPE_REQUEST_TIMEOUT_MS,
} from "#/modules/stripe/constants";
import {
  StripeCustomerSearchResponseSchema,
  StripeDisputeListResponseSchema,
  StripeIdResponseSchema,
  StripePaymentIntentResponseSchema,
  StripeSubscriptionListResponseSchema,
  StripeSubscriptionResponseSchema,
  StripeUrlResponseSchema,
} from "#/modules/stripe/schemas";
import type { CheckoutInput, StripeGateway } from "#/modules/stripe/types";

import {
  StripeBadResponse,
  StripeRefused,
  StripeTimeout,
  StripeUnreachable,
  type StripeFailure,
} from "./stripe-failures";

const failedWith = (call: string, otherwise: typeof StripeUnreachable | typeof StripeBadResponse) => (cause: unknown) =>
  cause instanceof Error && cause.name === "TimeoutError"
    ? new StripeTimeout({ call, limitMs: STRIPE_REQUEST_TIMEOUT_MS, cause })
    : new otherwise({ call, cause });

const send = <S extends z.ZodType>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  schema: S,
  init: RequestInit,
): Effect.Effect<z.infer<S>, StripeFailure> =>
  Effect.gen(function* () {
    const call = `Stripe ${method} ${path.split("?")[0]}`;
    const signal = AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS);
    const response = yield* Effect.tryPromise({
      try: () => fetch(`${STRIPE_API_BASE_URL}${path}`, { ...init, method, signal }),
      catch: failedWith(call, StripeUnreachable),
    });
    if (!response.ok) return yield* new StripeRefused({ call, status: response.status });
    const body = yield* Effect.tryPromise({ try: () => response.json(), catch: failedWith(call, StripeBadResponse) });
    return yield* Effect.try({
      try: () => schema.parse(body),
      catch: (cause) => new StripeBadResponse({ call, cause }),
    });
  });

export type StripeBrandingFiles = { iconFileId?: string; logoFileId?: string };

const brandingFields = ({ iconFileId, logoFileId }: StripeBrandingFiles) => {
  const fields = [["branding_settings[display_name]", "EliseLAB"]];
  for (const [key, fileId] of [
    ["icon", iconFileId],
    ["logo", logoFileId],
  ] as const) {
    if (fileId) fields.push([`branding_settings[${key}][type]`, "file"], [`branding_settings[${key}][file]`, fileId]);
  }
  return fields;
};

const purchaseFields = ({ accountId, lifetimePlanId }: CheckoutInput) =>
  lifetimePlanId
    ? {
        mode: "payment",
        "payment_intent_data[metadata][accountId]": accountId,
        "payment_intent_data[metadata][lifetimePlanId]": lifetimePlanId,
        "invoice_creation[enabled]": "true",
        expires_at: String(Math.floor(Date.now() / 1000) + STRIPE_LIFETIME_SESSION_SECONDS),
      }
    : { mode: "subscription", "subscription_data[metadata][accountId]": accountId };

export const stripeGateway = (secretKey: string, brandingFiles: StripeBrandingFiles = {}): StripeGateway => {
  const headers = { authorization: `Bearer ${secretKey}`, "stripe-version": STRIPE_API_VERSION };
  const get = <S extends z.ZodType>(path: string, schema: S): Effect.Effect<z.infer<S>, StripeFailure> =>
    send("GET", path, schema, { headers });
  const post = <S extends z.ZodType>(
    path: string,
    schema: S,
    form: URLSearchParams,
    idempotencyKey?: string,
  ): Effect.Effect<z.infer<S>, StripeFailure> => {
    const postHeaders = new Headers(headers);
    postHeaders.set("content-type", "application/x-www-form-urlencoded");
    if (idempotencyKey) postHeaders.set("idempotency-key", idempotencyKey);
    return send("POST", path, schema, { headers: postHeaders, body: form.toString() });
  };

  const lookup = (subscriptionId: string) =>
    get(`/subscriptions/${encodeURIComponent(subscriptionId)}`, StripeSubscriptionResponseSchema);

  return {
    findCustomer: ({ accountId }) =>
      get(
        `/customers/search?query=${encodeURIComponent(`metadata['accountId']:'${accountId}'`)}&limit=1`,
        StripeCustomerSearchResponseSchema,
      ).pipe(Effect.map((found) => found.data[0] ?? null)),
    createCustomer: ({ name, email, accountId }) => {
      const form = new URLSearchParams({ name, "metadata[accountId]": accountId });
      if (email) form.set("email", email);
      return post("/customers", StripeIdResponseSchema, form, `eliselab-customer-${accountId}`);
    },
    createCheckoutSession: (input) =>
      post(
        "/checkout/sessions",
        StripeUrlResponseSchema,
        new URLSearchParams([
          ...brandingFields(brandingFiles),
          ...Object.entries({
            ...purchaseFields(input),
            customer: input.customerId,
            client_reference_id: input.accountId,
            "line_items[0][price]": input.priceId,
            "line_items[0][quantity]": "1",
            "payment_method_types[0]": "card",
            allow_promotion_codes: "false",
            "tax_id_collection[enabled]": "true",
            "customer_update[name]": "auto",
            "customer_update[address]": "auto",
            success_url: input.successUrl,
            cancel_url: input.cancelUrl,
          }),
        ]),
      ),
    createPortalSession: ({ customerId, returnUrl }) =>
      post(
        "/billing_portal/sessions",
        StripeUrlResponseSchema,
        new URLSearchParams({ customer: customerId, return_url: returnUrl }),
      ),
    changeSubscriptionPrice: ({ subscriptionId, priceId }) =>
      Effect.gen(function* () {
        const found = yield* lookup(subscriptionId);
        const item = found.items.data[0];
        if (!item) {
          const cause = new Error(`Stripe subscription ${subscriptionId} has no item`);
          return yield* new StripeBadResponse({ call: "Stripe GET /subscriptions", cause });
        }
        yield* post(
          `/subscriptions/${encodeURIComponent(subscriptionId)}`,
          StripeIdResponseSchema,
          new URLSearchParams({ "items[0][id]": item.id, "items[0][price]": priceId }),
        );
      }),
    retrieveSubscription: (subscriptionId) =>
      Effect.map(lookup(subscriptionId), (found) => {
        const item = found.items.data[0];
        const periodEnd = item?.current_period_end ?? found.current_period_end;
        return {
          id: found.id,
          customerId: found.customer,
          status: found.status,
          priceId: item?.price.id ?? null,
          currentPeriodEnd: periodEnd === undefined ? null : new Date(periodEnd * 1000),
          cancelAtPeriodEnd: found.cancel_at_period_end,
          accountId: found.metadata.accountId ?? null,
        };
      }),
    retrievePayment: (paymentIntentId) =>
      Effect.gen(function* () {
        const id = encodeURIComponent(paymentIntentId);
        const found = yield* get(`/payment_intents/${id}?expand[]=latest_charge`, StripePaymentIntentResponseSchema);
        const disputes = yield* get(`/disputes?payment_intent=${id}&limit=100`, StripeDisputeListResponseSchema);
        return {
          id: found.id,
          status: found.status,
          customerId: found.customer ?? null,
          accountId: found.metadata.accountId ?? null,
          lifetimePlanId: found.metadata.lifetimePlanId ?? null,
          refunded: found.latest_charge?.refunded ?? false,
          disputeStatuses: disputes.data.map((dispute) => dispute.status),
        };
      }),
    listSubscriptions: (customerId) =>
      get(
        `/subscriptions?customer=${encodeURIComponent(customerId)}&limit=100`,
        StripeSubscriptionListResponseSchema,
      ).pipe(
        Effect.map((found) =>
          found.data.map((subscription) => ({
            id: subscription.id,
            status: subscription.status,
            cancelAtPeriodEnd: subscription.cancel_at_period_end,
          })),
        ),
      ),
    endSubscriptionAtPeriodEnd: (subscriptionId) =>
      post(
        `/subscriptions/${encodeURIComponent(subscriptionId)}`,
        StripeIdResponseSchema,
        new URLSearchParams({ cancel_at_period_end: "true" }),
      ).pipe(Effect.asVoid),
    cancelSubscription: (subscriptionId) =>
      send("DELETE", `/subscriptions/${encodeURIComponent(subscriptionId)}`, StripeIdResponseSchema, {
        headers,
      }).pipe(Effect.asVoid),
  };
};
