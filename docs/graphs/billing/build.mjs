// Builds the billing graph data files; run: node build.mjs <outDir>
import fs from "node:fs";
import path from "node:path";

const E = "apps/elise-engine-api/src/modules/";
const W = "apps/elise-frontend-web/src/";
const out = process.argv[2];

const edge = (from, to, label, style) => ({
  id: `${from}--${to}`,
  from,
  to,
  ...(label && { label }),
  ...(style && { style }),
});

const graphs = {};

// ---------------------------------------------------------------- overview
graphs.index = {
  title: "Billing: overview",
  summary:
    "An account is on Free, a 7-day trial, or a paid Stripe plan (monthly, yearly or lifetime). Only the account owner pays. Stripe tells the Engine what was paid through a webhook; the Engine checks the plan when a Scan or a Runner is added. Each card on the left opens one journey.",
  nodes: [
    {
      id: "plan-page",
      kind: "page",
      label: "Plan page",
      summary: "Settings > Plan and billing in the dashboard: the plan, the offers and the buttons to pay.",
      source: `${W}routes/_app/settings.plan.tsx:9`,
    },
    {
      id: "j-checkout",
      kind: "service",
      label: "1. Buy a plan",
      summary: "The owner picks a plan, pays on Stripe's page, and the plan page waits for the webhook.",
      source: `${E}plan/handlers/plan-billing-svc.ts:77`,
      href: "checkout.html",
      badges: ["POST /usage/plan/checkout"],
    },
    {
      id: "j-webhook",
      kind: "service",
      label: "2. Stripe webhook",
      summary: "Stripe events write the subscription or the lifetime payment on the account.",
      source: `${E}stripe/handlers/stripe-webhook-svc.ts:36`,
      href: "webhook.html",
      badges: ["POST /stripe/webhook"],
    },
    {
      id: "j-change",
      kind: "service",
      label: "3. Change or manage",
      summary: "The owner switches plan or interval, or opens Stripe's billing portal.",
      source: `${E}plan/handlers/plan-billing-svc.ts:147`,
      href: "change.html",
      badges: ["2 endpoints"],
    },
    {
      id: "j-limits",
      kind: "service",
      label: "4. Plan limits",
      summary: "What Free, the trial and a paid plan allow when a Scan starts or a Runner is added.",
      source: `${E}billing/utils/free-utils.ts:11`,
      href: "limits.html",
      badges: ["Free: 5 Scans/day"],
    },
    {
      id: "neon",
      kind: "data",
      label: "Neon tables",
      summary: "Plans, the account's subscription row, lifetime payments and the trial end.",
      source: `${E}stripe/queries/subscription-queries.ts:63`,
    },
    {
      id: "stripe",
      kind: "external",
      label: "Stripe",
      summary: "Customers, Checkout, the billing portal, subscriptions and payments.",
      source: `${E}stripe/lib/stripe-api.ts:81`,
    },
    {
      id: "scan-start",
      kind: "external",
      label: "Scan: start",
      summary: "The Scan graphs: plan rules refuse a Scan in queueScanSvc.",
      source: "docs/graphs/scan/start.html",
    },
  ],
  edges: [
    edge("plan-page", "j-checkout", "Upgrade / Buy"),
    edge("plan-page", "j-change", "Switch / Manage billing"),
    edge("j-checkout", "stripe", "Checkout session"),
    edge("j-change", "stripe", "price change / portal"),
    edge("stripe", "j-webhook", "events"),
    edge("j-webhook", "neon", "subscription, lifetime"),
    edge("j-limits", "neon", "plan state, Free use"),
    edge("scan-start", "j-limits", "uses", "link"),
    edge("plan-page", "neon", "GET /usage/plan"),
  ],
};

// ---------------------------------------------------------------- 1. checkout
graphs.checkout = {
  title: "Billing 1: Buy a plan",
  summary:
    "The account owner picks a plan and an interval. The Engine finds or makes the Stripe customer and opens a Checkout session. After paying, Stripe sends the person back to the plan page, which polls until the webhook has written the plan.",
  nodes: [
    {
      id: "offers",
      kind: "component",
      label: "Plan offers",
      summary: "The compare-plans table, the Upgrade button and the lifetime offers.",
      source: `${W}modules/plan/components/compare-plans.tsx:139`,
      steps: [
        {
          n: 1,
          text: "Owner picks a plan and month, year or lifetime.",
          source: `${W}modules/plan/components/compare-plans.tsx:148`,
        },
        {
          n: 2,
          text: "Buttons are off while a checkout is sending or the plan blocks it.",
          source: `${W}modules/plan/components/compare-plans.tsx:147`,
        },
      ],
    },
    {
      id: "actions",
      kind: "service",
      label: "usePlanActions",
      summary: "The mutations that start Checkout and send the browser to Stripe.",
      source: `${W}modules/plan/hooks/plan-actions.ts:16`,
      steps: [
        {
          n: 3,
          text: "Calls startPlanCheckout, which posts to /usage/plan/checkout.",
          source: `${W}modules/plan/api/plan-api.ts:13`,
        },
        {
          n: 16,
          text: "Remembers the interval and sends the browser to the Stripe URL.",
          source: `${W}modules/plan/hooks/plan-actions.ts:20`,
        },
        {
          n: 17,
          text: "On an error, shows the Engine's message under the button.",
          error: true,
          source: `${W}modules/plan/components/compare-plans.tsx:152`,
        },
      ],
    },
    {
      id: "checkout-ep",
      kind: "endpoint",
      label: "Start Checkout",
      method: "POST",
      path: "/usage/plan/checkout",
      summary: "Opens a Stripe Checkout session for one plan and interval.",
      source: `${E}plan/api/create-plan-checkout.ts:15`,
      steps: [
        {
          n: 4,
          text: "Answers 403 without the company:plan:manage power.",
          error: true,
          source: `${E}plan/api/create-plan-checkout.ts:18`,
        },
        { n: 15, text: "Answers the Checkout URL.", source: `${E}plan/api/create-plan-checkout.ts:40` },
      ],
    },
    {
      id: "checkout-svc",
      kind: "service",
      label: "startPlanCheckoutSvc",
      summary: "Applies the rules for buying, then makes the Stripe session.",
      source: `${E}plan/handlers/plan-billing-svc.ts:77`,
      steps: [
        {
          n: 5,
          text: "For lifetime, counts the lifetime places already taken.",
          source: `${E}plan/handlers/plan-billing-svc.ts:141`,
        },
        {
          n: 6,
          text: "Answers 403 when the caller is not the account owner.",
          error: true,
          source: `${E}account-owner/queries/account-owner-queries.ts:31`,
        },
        {
          n: 7,
          text: "Answers 409 for a lifetime holder or a live Stripe subscription.",
          error: true,
          source: `${E}plan/handlers/plan-billing-svc.ts:92`,
        },
        {
          n: 8,
          text: "Answers 400 when the plan or its price for that interval is not offered.",
          error: true,
          source: `${E}plan/handlers/plan-billing-svc.ts:43`,
        },
        {
          n: 9,
          text: "Answers 409 when lifetime is sold out or the team is over the plan's seats.",
          error: true,
          source: `${E}plan/handlers/plan-billing-svc.ts:104`,
        },
        {
          n: 10,
          text: "Uses the known Stripe customer, or finds or makes one.",
          source: `${E}plan/handlers/plan-billing-svc.ts:109`,
        },
        {
          n: 13,
          text: "Makes the session with return links to the plan page.",
          source: `${E}plan/handlers/plan-billing-svc.ts:117`,
        },
      ],
    },
    {
      id: "neon",
      kind: "data",
      label: "Plans and subscription",
      summary: "The offered plans with Stripe price ids, and the account's subscription row.",
      source: `${E}plan/queries/plan-queries.ts:51`,
      steps: [
        {
          n: 11,
          text: "Gives the plan, its prices, the seats and the stored customer.",
          source: `${E}plan/queries/plan-queries.ts:102`,
        },
      ],
    },
    {
      id: "stripe",
      kind: "external",
      label: "Stripe",
      summary: "Stripe's API and its hosted Checkout page.",
      source: `${E}stripe/lib/stripe-api.ts:117`,
      details:
        "The session carries `client_reference_id` = account id, card only, no promotion codes, tax id collection on.",
      steps: [
        {
          n: 12,
          text: "Finds the customer by account id, or makes one with the owner's email.",
          source: `${E}stripe/lib/stripe-api.ts:101`,
        },
        {
          n: 14,
          text: "Answers the Checkout URL; an error becomes a 502.",
          error: true,
          source: `${E}stripe/lib/stripe-api.ts:117`,
        },
        { n: 18, text: "Person pays, or cancels, on Stripe's page.", source: `${E}stripe/lib/stripe-api.ts:117` },
        {
          n: 19,
          text: "Sends checkout events to the webhook.",
          source: `${E}stripe/constants/index.ts:17`,
          details: "Hand-off: **webhook.html**.",
        },
      ],
    },
    {
      id: "plan-card",
      kind: "component",
      label: "Plan card",
      summary: "The plan page's card that waits for the payment to show.",
      source: `${W}modules/plan/components/plan-card.tsx:206`,
      steps: [
        {
          n: 20,
          text: "Back on ?checkout=success, polls the plan every 3 s, at most 20 times.",
          source: `${W}modules/plan/components/plan-card.tsx:216`,
        },
        {
          n: 21,
          text: "Stops when the plan is an active Stripe plan.",
          source: `${W}modules/plan/utils/plan-format.ts:146`,
        },
        {
          n: 22,
          text: "Says when it gave up, or when the checkout was cancelled.",
          error: true,
          source: `${W}modules/plan/components/plan-card.tsx:100`,
        },
      ],
    },
    {
      id: "plan-ep",
      kind: "endpoint",
      label: "Read the plan",
      method: "GET",
      path: "/usage/plan",
      summary: "Answers the account's plan, status, interval, owner and Free use.",
      source: `${E}plan/api/get-plan.ts:12`,
      steps: [
        {
          n: 23,
          text: "Answers 403 without the company:plan:read power.",
          error: true,
          source: `${E}plan/api/get-plan.ts:12`,
        },
      ],
    },
  ],
  edges: [
    edge("offers", "actions", "planKey, interval"),
    edge("actions", "checkout-ep", "server fn"),
    edge("checkout-ep", "checkout-svc", "handled by", "link"),
    edge("checkout-svc", "neon", "plan, seats, customer"),
    edge("checkout-svc", "stripe", "customer + session"),
    edge("actions", "stripe", "browser to Checkout URL"),
    edge("stripe", "plan-card", "back to /settings/plan"),
    edge("plan-card", "plan-ep", "poll"),
    edge("plan-ep", "neon", "subscription row"),
  ],
};

// ---------------------------------------------------------------- 2. webhook
graphs.webhook = {
  title: "Billing 2: Stripe webhook",
  summary:
    "Stripe posts events to /stripe/webhook. The Engine checks the signature, then either writes the subscription on the account or records a lifetime payment. A lifetime holder's subscriptions stop renewing.",
  nodes: [
    {
      id: "stripe",
      kind: "external",
      label: "Stripe",
      summary: "Sends signed events and answers the reads the Engine makes.",
      source: `${E}stripe/lib/stripe-api.ts:81`,
      details:
        "Events handled: `customer.subscription.created/updated/deleted`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.payment_failed`, `charge.refunded`, `refund.failed`, `charge.dispute.created/updated`.",
      steps: [{ n: 1, text: "Posts a signed event.", source: `${E}stripe/constants/index.ts:12` }],
    },
    {
      id: "webhook-ep",
      kind: "endpoint",
      label: "Receive an event",
      method: "POST",
      path: "/stripe/webhook",
      summary: "Checks the signature and hands the event on.",
      source: `${E}stripe/api/receive-stripe-webhook.ts:12`,
      steps: [
        {
          n: 2,
          text: "Answers 500 when STRIPE_WEBHOOK_SECRET is not set.",
          error: true,
          source: `${E}stripe/api/receive-stripe-webhook.ts:14`,
        },
        {
          n: 3,
          text: "Answers 400 for a bad signature or one older than 300 s.",
          error: true,
          source: `${E}stripe/utils/stripe-utils.ts:31`,
        },
        {
          n: 4,
          text: "Answers 400 when the body is not a Stripe event.",
          error: true,
          source: `${E}stripe/handlers/stripe-webhook-svc.ts:30`,
        },
        {
          n: 22,
          text: "Answers { handled } with 200, so Stripe does not retry an ignored event.",
          source: `${E}stripe/api/receive-stripe-webhook.ts:24`,
        },
      ],
    },
    {
      id: "event-svc",
      kind: "service",
      label: "handleStripeEventSvc",
      summary: "Sorts the event into the subscription path or the lifetime path.",
      source: `${E}stripe/handlers/stripe-webhook-svc.ts:36`,
      steps: [
        {
          n: 5,
          text: "Ignores event types it does not handle.",
          source: `${E}stripe/handlers/stripe-webhook-svc.ts:45`,
        },
        {
          n: 6,
          text: "Payment events and payment-mode checkouts go to the lifetime path.",
          source: `${E}stripe/handlers/stripe-webhook-svc.ts:52`,
        },
        { n: 7, text: "Reads the subscription from Stripe.", source: `${E}stripe/handlers/stripe-webhook-svc.ts:61` },
        {
          n: 8,
          text: "Ignores it, with a warning, when no plan has its price id.",
          error: true,
          source: `${E}stripe/handlers/stripe-webhook-svc.ts:64`,
        },
        {
          n: 9,
          text: "Finds the account from client_reference_id, metadata or the customer.",
          source: `${E}stripe/handlers/stripe-webhook-svc.ts:73`,
        },
        {
          n: 10,
          text: "Ignores it, with a warning, when no account is found.",
          error: true,
          source: `${E}stripe/handlers/stripe-webhook-svc.ts:76`,
        },
        {
          n: 11,
          text: "A lifetime holder: stops the subscription renewing; a paid one must be refunded by hand.",
          error: true,
          source: `${E}stripe/handlers/stripe-webhook-svc.ts:84`,
        },
      ],
    },
    {
      id: "write-sub",
      kind: "service",
      label: "writeSubscriptionEffect",
      summary: "Upserts the account's one subscription row.",
      source: `${E}stripe/handlers/subscription-svc.ts:8`,
      steps: [
        {
          n: 12,
          text: "Writes plan, interval, status, period end and cancel-at-period-end.",
          source: `${E}stripe/queries/subscription-queries.ts:63`,
        },
        {
          n: 13,
          text: "Keeps the first past_due time, for the 7-day grace.",
          source: `${E}stripe/queries/subscription-queries.ts:70`,
        },
        {
          n: 14,
          text: "Does not overwrite an active lifetime row, or another live subscription.",
          source: `${E}stripe/queries/subscription-queries.ts:77`,
        },
      ],
    },
    {
      id: "lifetime-svc",
      kind: "service",
      label: "syncLifetimePaymentSvc",
      summary: "Records a lifetime payment, and its refund or dispute.",
      source: `${E}stripe/handlers/lifetime-svc.ts:49`,
      steps: [
        {
          n: 15,
          text: "Reads the payment; ignores one that is not a succeeded lifetime payment.",
          source: `${E}stripe/handlers/lifetime-svc.ts:56`,
        },
        {
          n: 16,
          text: "Ignores it, with a warning, when the account, plan or customer is unknown.",
          error: true,
          source: `${E}stripe/handlers/lifetime-svc.ts:67`,
        },
        {
          n: 17,
          text: "Records the payment; a refund or lost dispute revokes it.",
          source: `${E}stripe/queries/lifetime-queries.ts:45`,
        },
        {
          n: 18,
          text: "Warns when over 100 places or paid twice: refund by hand.",
          error: true,
          source: `${E}stripe/handlers/lifetime-svc.ts:80`,
        },
        {
          n: 19,
          text: "Paid: stops every subscription of the customer renewing.",
          source: `${E}stripe/handlers/lifetime-svc.ts:90`,
        },
        {
          n: 20,
          text: "Revoked: writes back any subscription still paid.",
          source: `${E}stripe/handlers/lifetime-svc.ts:32`,
        },
      ],
    },
    {
      id: "stop-renewal",
      kind: "service",
      label: "stopRenewalEffect",
      summary: "Cancels a subscription that should not renew.",
      source: `${E}stripe/handlers/lifetime-svc.ts:18`,
      steps: [
        {
          n: 21,
          text: "Cancels an unpaid one now; a paid one ends at its period end.",
          source: `${E}stripe/handlers/lifetime-svc.ts:25`,
        },
      ],
    },
    {
      id: "neon-sub",
      kind: "data",
      label: "Subscription row",
      summary: "One row per account: plan, status, Stripe ids, past_due time.",
      source: `${E}stripe/queries/subscription-queries.ts:63`,
    },
    {
      id: "neon-life",
      kind: "data",
      label: "Lifetime payments",
      summary: "Lifetime payments per account, with refunded or disputed ones marked.",
      source: `${E}stripe/queries/lifetime-queries.ts:45`,
    },
  ],
  edges: [
    edge("stripe", "webhook-ep", "signed event"),
    edge("webhook-ep", "event-svc", "handled by", "link"),
    edge("event-svc", "stripe", "retrieve subscription"),
    edge("event-svc", "write-sub", "account, plan"),
    edge("event-svc", "stop-renewal", "lifetime holder"),
    edge("event-svc", "lifetime-svc", "payment_intent"),
    edge("write-sub", "neon-sub", "upsert"),
    edge("lifetime-svc", "stripe", "payment, subscriptions"),
    edge("lifetime-svc", "neon-life", "record"),
    edge("lifetime-svc", "stop-renewal", "paid"),
    edge("lifetime-svc", "write-sub", "revoked: restore"),
    edge("stop-renewal", "stripe", "cancel / end at period"),
  ],
};

// ---------------------------------------------------------------- 3. change
graphs.change = {
  title: "Billing 3: Change plan or manage billing",
  summary:
    "The owner of an active Stripe subscription can switch plan, or go from monthly to yearly, in the dashboard. Everything else (card, invoices, cancel) is in Stripe's billing portal. Stripe's webhook then writes the result.",
  nodes: [
    {
      id: "switch-dialog",
      kind: "component",
      label: "Switch plan dialog",
      summary: "The compare-plans dialog that switches an active subscription.",
      source: `${W}modules/plan/components/compare-plans.tsx:100`,
      steps: [
        {
          n: 1,
          text: "Owner confirms the new plan or yearly billing.",
          source: `${W}modules/plan/components/compare-plans.tsx:111`,
        },
        {
          n: 11,
          text: "On success, closes and polls the plan until it shows the switch.",
          source: `${W}modules/plan/components/compare-plans.tsx:113`,
        },
        {
          n: 12,
          text: "On an error, shows the Engine's message in the dialog.",
          error: true,
          source: `${W}modules/plan/components/compare-plans.tsx:101`,
        },
      ],
    },
    {
      id: "change-ep",
      kind: "endpoint",
      label: "Change plan",
      method: "POST",
      path: "/usage/plan/change",
      summary: "Switches the price of the account's Stripe subscription.",
      source: `${E}plan/api/change-plan.ts:13`,
      steps: [
        {
          n: 2,
          text: "Answers 403 without the company:plan:manage power.",
          error: true,
          source: `${E}plan/api/change-plan.ts:16`,
        },
        { n: 10, text: "Answers the new plan key.", source: `${E}plan/handlers/plan-billing-svc.ts:194` },
      ],
    },
    {
      id: "change-svc",
      kind: "service",
      label: "changePlanSvc",
      summary: "Allows one change at a time on an active subscription.",
      source: `${E}plan/handlers/plan-billing-svc.ts:147`,
      details:
        '409 messages:\n- "Only an account with an active Stripe subscription can change plan."\n- "This account is already on the … plan"\n- "A yearly subscription cannot switch to monthly. …"\n- "Change the plan or the billing interval, not both at once."\n- over the target plan\'s seats',
      steps: [
        {
          n: 3,
          text: "Answers 403 when the caller is not the owner; 409 for a lifetime holder.",
          error: true,
          source: `${E}plan/handlers/plan-billing-svc.ts:157`,
        },
        {
          n: 4,
          text: "Answers 409 without an active Stripe subscription.",
          error: true,
          source: `${E}plan/handlers/plan-billing-svc.ts:160`,
        },
        {
          n: 5,
          text: "Answers 409 for the same plan, yearly to monthly, or both changed.",
          error: true,
          source: `${E}plan/handlers/plan-billing-svc.ts:169`,
        },
        {
          n: 6,
          text: "Answers 409 when the team is over the new plan's seats.",
          error: true,
          source: `${E}plan/handlers/plan-billing-svc.ts:189`,
        },
        {
          n: 7,
          text: "Asks Stripe to change the subscription's price.",
          source: `${E}plan/handlers/plan-billing-svc.ts:191`,
        },
      ],
    },
    {
      id: "manage-btn",
      kind: "component",
      label: "Manage billing",
      summary: "The plan card button that opens Stripe's billing portal.",
      source: `${W}modules/plan/components/plan-card.tsx:79`,
      steps: [
        {
          n: 13,
          text: "Owner clicks Manage billing; it posts to /usage/plan/portal.",
          source: `${W}modules/plan/components/plan-card.tsx:86`,
        },
        {
          n: 18,
          text: 'Sends the browser to the portal, or shows "We couldn\'t open the payment page."',
          source: `${W}modules/plan/hooks/plan-actions.ts:11`,
        },
      ],
    },
    {
      id: "portal-ep",
      kind: "endpoint",
      label: "Open the portal",
      method: "POST",
      path: "/usage/plan/portal",
      summary: "Makes a Stripe billing portal session for the account's customer.",
      source: `${E}plan/api/create-plan-portal.ts:12`,
      details: "Handled by `openBillingPortalSvc` (`plan/handlers/plan-billing-svc.ts:197`).",
      steps: [
        {
          n: 14,
          text: "Answers 403 without the power, or when the caller is not the owner.",
          error: true,
          source: `${E}plan/handlers/plan-billing-svc.ts:205`,
        },
        {
          n: 15,
          text: 'Answers 404 "This account has no billing record yet".',
          error: true,
          source: `${E}plan/handlers/plan-billing-svc.ts:208`,
        },
        {
          n: 17,
          text: "Answers the portal URL, which returns to /settings/plan.",
          source: `${E}plan/handlers/plan-billing-svc.ts:209`,
        },
      ],
    },
    {
      id: "neon",
      kind: "data",
      label: "Plans and subscription",
      summary: "The offered plans and the account's subscription row.",
      source: `${E}plan/queries/plan-queries.ts:102`,
    },
    {
      id: "stripe",
      kind: "external",
      label: "Stripe",
      summary: "Changes the subscription, hosts the portal, then sends webhook events.",
      source: `${E}stripe/lib/stripe-api.ts:146`,
      details: "Hand-off: **webhook.html** writes the new plan or the cancel.",
      steps: [
        { n: 8, text: "Changes the price of the subscription's item.", source: `${E}stripe/lib/stripe-api.ts:146` },
        { n: 9, text: "A Stripe error answers 502.", error: true, source: `${E}stripe/lib/stripe-failures.ts` },
        { n: 16, text: "Makes the portal session.", source: `${E}stripe/lib/stripe-api.ts:140` },
        { n: 19, text: "Sends customer.subscription.updated or deleted.", source: `${E}stripe/constants/index.ts:12` },
      ],
    },
  ],
  edges: [
    edge("switch-dialog", "change-ep", "planKey, interval"),
    edge("change-ep", "change-svc", "handled by", "link"),
    edge("change-svc", "neon", "subscription, plan, seats"),
    edge("change-svc", "stripe", "change price"),
    edge("manage-btn", "portal-ep", "server fn"),
    edge("portal-ep", "neon", "customer id"),
    edge("portal-ep", "stripe", "portal session"),
    edge("manage-btn", "stripe", "browser to portal"),
  ],
};

// ---------------------------------------------------------------- 4. limits
graphs.limits = {
  title: "Billing 4: Plan limits",
  summary:
    "When FREE_PLAN is on, an account with no plan, a trial, or a canceled plan is on Free: only the owner scans, 5 Scans a day, and Runners and repos are capped. A paid plan blocks Scans when its trial ended or payment failed past a 7-day grace.",
  nodes: [
    {
      id: "scan-start",
      kind: "service",
      label: "Scan start",
      summary: "submitScanSvc and queueScanSvc, which apply these rules; see the Scan graphs.",
      source: `${E}scans/handlers/create-scan-svc.ts:328`,
      details: "See **../scan/start.html**.",
      steps: [
        { n: 1, text: "Loads the month's spend and the plan.", source: `${E}scans/handlers/create-scan-svc.ts:311` },
        {
          n: 4,
          text: "With a Runner and no plan, starts a 7-day trial (only when Free is off).",
          source: `${E}scans/handlers/create-scan-svc.ts:322`,
        },
        {
          n: 6,
          text: "On Free, refuses a caller who is not the owner.",
          error: true,
          source: `${E}scans/handlers/create-scan-svc.ts:53`,
        },
        {
          n: 9,
          text: "Not on Free: refuses with the plan's block (429).",
          error: true,
          source: `${E}scans/handlers/create-scan-svc.ts:133`,
        },
        {
          n: 11,
          text: "On Free: refuses when paused or 5 Scans ran today (429).",
          error: true,
          source: `${E}scans/handlers/create-scan-svc.ts:153`,
        },
      ],
    },
    {
      id: "plan-of",
      kind: "service",
      label: "planOfEffect",
      summary: "Reads the account's plan state: plan, status, trial end, past_due time.",
      source: `${E}billing/queries/billing-queries.ts:41`,
      steps: [
        {
          n: 2,
          text: "Joins the subscription row and the trial end.",
          source: `${E}billing/queries/billing-queries.ts:41`,
        },
      ],
    },
    {
      id: "on-free",
      kind: "service",
      label: "isOnFree",
      summary: "Decides when an account counts as Free.",
      source: `${E}billing/utils/free-utils.ts:11`,
      steps: [
        {
          n: 3,
          text: "Free when FREE_PLAN is on and there is no plan, a trial, or a canceled or incomplete plan.",
          source: `${E}billing/utils/free-utils.ts:16`,
        },
      ],
    },
    {
      id: "trial",
      kind: "service",
      label: "startTrialEffect",
      summary: "Gives an account one 7-day trial, once.",
      source: `${E}billing/queries/billing-queries.ts:76`,
      steps: [
        {
          n: 5,
          text: "Sets the trial end only when none was set and no subscription exists.",
          source: `${E}billing/queries/billing-queries.ts:85`,
        },
      ],
    },
    {
      id: "scan-block",
      kind: "service",
      label: "scanBlockOf",
      summary: "The block a paid plan's state puts on new Scans.",
      source: `${E}billing/utils/billing-utils.ts:13`,
      steps: [
        { n: 7, text: "Trial ended: NO_ACTIVE_PLAN.", error: true, source: `${E}billing/utils/billing-utils.ts:15` },
        {
          n: 8,
          text: "past_due over 7 days, or unpaid: PAYMENT_FAILED.",
          error: true,
          source: `${E}billing/utils/billing-utils.ts:19`,
        },
      ],
    },
    {
      id: "free-block",
      kind: "service",
      label: "freeBlockOf",
      summary: "The Free limits: a pause, and 5 Scans a UTC day.",
      source: `${E}billing/utils/free-utils.ts:39`,
      steps: [{ n: 10, text: "Counts today's Scans from Free use.", source: `${E}billing/queries/free-queries.ts:79` }],
    },
    {
      id: "places",
      kind: "service",
      label: "Free places",
      summary: "Caps the Runners and repos a Free account may hold.",
      source: `${E}runners/handlers/runner-place-svc.ts:9`,
      steps: [
        {
          n: 12,
          text: "Adding a Runner on Free: 409 when the Runner places are taken.",
          error: true,
          source: `${E}runners/handlers/runner-place-svc.ts:16`,
          details: "See **../runner-pairing/pair.html** and **login.html**.",
        },
        {
          n: 13,
          text: "Adding a repo on Free: 409 when the repo places are taken.",
          error: true,
          source: `${E}scan-ledger/queries/repo-place-queries.ts:13`,
        },
      ],
    },
    {
      id: "free-alert",
      kind: "service",
      label: "Free alert (cron)",
      summary: "Mails the operator once when 100 finished accounts are on Free.",
      source: `${E}billing/handlers/free-alert-svc.ts:15`,
      details:
        "Runs daily at 03:17 UTC from the Worker's `scheduled` handler (`src/index.ts:174`), next to upload retention. The cron is `triggers` in `apps/elise-engine-api/wrangler.jsonc:49`; it was off from #736 (2026-12-04) until #1046 (2026-12-17).",
      steps: [
        {
          n: 14,
          text: "Skips without OPERATOR_EMAIL, or when it was already sent.",
          source: `${E}billing/handlers/free-alert-svc.ts:23`,
        },
        {
          n: 15,
          text: "Claims the alert and queues the mail.",
          source: `${E}billing/handlers/free-alert-svc.ts:26`,
        },
        {
          n: 16,
          text: "If the mail cannot be queued, releases the claim so the next run tries again.",
          error: true,
          source: `${E}billing/handlers/free-alert-svc.ts:30`,
        },
      ],
    },
    {
      id: "neon",
      kind: "data",
      label: "Billing tables",
      summary: "Subscription row, trial end, Free use, repo and Runner places, alert claim.",
      source: `${E}billing/queries/free-queries.ts:20`,
    },
  ],
  edges: [
    edge("scan-start", "plan-of", "accountId"),
    edge("scan-start", "on-free", "plan"),
    edge("scan-start", "trial", "no plan + Runner"),
    edge("scan-start", "scan-block", "paid plan"),
    edge("scan-start", "free-block", "on Free"),
    edge("scan-start", "places", "new repo"),
    edge("plan-of", "neon", "subscription, trial"),
    edge("trial", "neon", "trial end"),
    edge("free-block", "neon", "today's Scans"),
    edge("places", "neon", "lock + count"),
    edge("free-alert", "neon", "Free accounts, claim"),
    edge("free-alert", "on-free", "per account"),
  ],
};

fs.mkdirSync(out, { recursive: true });
for (const [name, g] of Object.entries(graphs))
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(g, null, 2));
console.log(Object.keys(graphs).join(" "));
