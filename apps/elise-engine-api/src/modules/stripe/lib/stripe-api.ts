import { z } from "zod";
import { withTimeLimit } from "#/lib/with-time-limit";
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

const parse = async <S extends z.ZodType>(response: Response, schema: S, what: string): Promise<z.infer<S>> => {
  if (!response.ok) throw new Error(`Stripe ${what} answered ${response.status}`);
  return schema.parse(await response.json());
};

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
  const send = <S extends z.ZodType>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    schema: S,
    init: RequestInit,
  ): Promise<z.infer<S>> =>
    withTimeLimit(`Stripe ${method} ${path.split("?")[0]}`, STRIPE_REQUEST_TIMEOUT_MS, async (signal) =>
      parse(await fetch(`${STRIPE_API_BASE_URL}${path}`, { ...init, method, signal }), schema, `${method} ${path}`),
    );
  const get = <S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S>> =>
    send("GET", path, schema, { headers });
  const post = <S extends z.ZodType>(
    path: string,
    schema: S,
    form: URLSearchParams,
    idempotencyKey?: string,
  ): Promise<z.infer<S>> => {
    const postHeaders = new Headers(headers);
    postHeaders.set("content-type", "application/x-www-form-urlencoded");
    if (idempotencyKey) postHeaders.set("idempotency-key", idempotencyKey);
    return send("POST", path, schema, { headers: postHeaders, body: form.toString() });
  };

  const lookup = (subscriptionId: string) =>
    get(`/subscriptions/${encodeURIComponent(subscriptionId)}`, StripeSubscriptionResponseSchema);

  return {
    findCustomer: async ({ accountId }) => {
      const found = await get(
        `/customers/search?query=${encodeURIComponent(`metadata['accountId']:'${accountId}'`)}&limit=1`,
        StripeCustomerSearchResponseSchema,
      );
      return found.data[0] ?? null;
    },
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
    changeSubscriptionPrice: async ({ subscriptionId, priceId }) => {
      const found = await lookup(subscriptionId);
      const item = found.items.data[0];
      if (!item) throw new Error(`Stripe subscription ${subscriptionId} has no item`);
      await post(
        `/subscriptions/${encodeURIComponent(subscriptionId)}`,
        StripeIdResponseSchema,
        new URLSearchParams({ "items[0][id]": item.id, "items[0][price]": priceId }),
      );
    },
    retrieveSubscription: async (subscriptionId) => {
      const found = await lookup(subscriptionId);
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
    },
    retrievePayment: async (paymentIntentId) => {
      const id = encodeURIComponent(paymentIntentId);
      const found = await get(`/payment_intents/${id}?expand[]=latest_charge`, StripePaymentIntentResponseSchema);
      const disputes = await get(`/disputes?payment_intent=${id}&limit=100`, StripeDisputeListResponseSchema);
      return {
        id: found.id,
        status: found.status,
        customerId: found.customer ?? null,
        accountId: found.metadata.accountId ?? null,
        lifetimePlanId: found.metadata.lifetimePlanId ?? null,
        refunded: found.latest_charge?.refunded ?? false,
        disputeStatuses: disputes.data.map((dispute) => dispute.status),
      };
    },
    listSubscriptions: async (customerId) => {
      const found = await get(
        `/subscriptions?customer=${encodeURIComponent(customerId)}&limit=100`,
        StripeSubscriptionListResponseSchema,
      );
      return found.data.map((subscription) => ({
        id: subscription.id,
        status: subscription.status,
        cancelAtPeriodEnd: subscription.cancel_at_period_end,
      }));
    },
    endSubscriptionAtPeriodEnd: async (subscriptionId) => {
      await post(
        `/subscriptions/${encodeURIComponent(subscriptionId)}`,
        StripeIdResponseSchema,
        new URLSearchParams({ cancel_at_period_end: "true" }),
      );
    },
    cancelSubscription: async (subscriptionId) => {
      await send("DELETE", `/subscriptions/${encodeURIComponent(subscriptionId)}`, StripeIdResponseSchema, { headers });
    },
  };
};
