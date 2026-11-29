// -----
// Stripe's REST API
// -----
export const STRIPE_API_BASE_URL = "https://api.stripe.com/v1";
export const STRIPE_API_VERSION = "2025-04-30.basil";
export const STRIPE_REQUEST_TIMEOUT_MS = 10_000;

// -----
// The webhook
// -----
export const STRIPE_WEBHOOK_SIGNATURE_TOLERANCE_SECONDS = 300;
export const STRIPE_WEBHOOK_SUBSCRIPTION_EVENTS: readonly string[] = [
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
];
export const STRIPE_WEBHOOK_PAID_CHECKOUT_EVENTS: readonly string[] = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
];
export const STRIPE_WEBHOOK_SESSION_EVENTS: readonly string[] = [
  ...STRIPE_WEBHOOK_PAID_CHECKOUT_EVENTS,
  "invoice.payment_failed",
];

// -----
// What can take a Lifetime back or give it back. Their objects name
// the PaymentIntent.
// -----
export const STRIPE_WEBHOOK_PAYMENT_EVENTS: readonly string[] = [
  "charge.refunded",
  "refund.failed",
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
];

// -----
// A dispute in one of these holds the money, or lost it. An inquiry
// (warning_*) and a won or prevented dispute do not.
// -----
export const STRIPE_BLOCKING_DISPUTE_STATUSES: readonly string[] = [
  "needs_response",
  "under_review",
  "appeal_needs_response",
  "appeal_under_review",
  "lost",
];

// -----
// How long a Lifetime checkout stays payable. Places are counted when
// it opens, so a short life keeps the overshoot of the limit small.
// -----
export const STRIPE_LIFETIME_SESSION_SECONDS = 60 * 60;
export const STRIPE_NOT_CONFIGURED_MESSAGE = "Stripe is not configured";

// -----
// A stored Subscription in one of these statuses is still the Account's
// plan, so an event for a different Stripe subscription must not replace it.
// -----
export const STRIPE_SUBSCRIPTION_LIVE_STATUSES = ["active", "past_due", "unpaid"] as const;
