import { z } from "zod";
import {
  BILLING_INTERVAL_VALUES,
  CREDIT_ENTRY_KIND_VALUES,
  RECURRING_BILLING_INTERVAL_VALUES,
  SCAN_KEY_SOURCE_VALUES,
  SUBSCRIPTION_SOURCE_VALUES,
  SUBSCRIPTION_STATUS_VALUES,
  TRIAL_STATUS_VALUES,
} from "../enums";
import { SCAN_PROFILES } from "../scan/dto";
import { CREDIT_DEFAULT_PLAN_KEY } from "./constants";

// -----
// The most a scan of one profile may spend (capUsd) and the credit it
// holds while it runs (holdUsd: the cap times the plan's markup). The
// markup stays out of the contract, so the dashboard reads the hold
// from here. holdUsd is null when no credit is held: an account on its
// own key, or with no plan.
// -----
export const ScanProfileCapSchema = z.object({
  profile: z.enum(SCAN_PROFILES),
  capUsd: z.number().positive(),
  holdUsd: z.number().min(0).nullable(),
});

// -----
// What an Account on Free keeps using when it holds more than Free
// does. A key is there only while its kind is over the limit, and its
// value is the picked ID, or null while the pick is missing: nobody
// picked, or the picked Repo or Runner was removed.
// -----
export const FreeKeepSchema = z.object({
  repoId: z.string().nullable().optional(),
  runnerId: z.string().nullable().optional(),
});

// -----
// PUT /usage/plan/keep: pick the listed Repo, the connected Runner,
// or both. Needs FREE_ADMIN_POWER. A kind left out stays as it was.
// -----
export const FreePickBodySchema = z
  .object({ repoId: z.uuid().optional(), runnerId: z.uuid().optional() })
  .refine((body) => body.repoId !== undefined || body.runnerId !== undefined, "Pick a Repo or a Runner");

export type FreeKeep = z.infer<typeof FreeKeepSchema>;
export type FreePickBody = z.infer<typeof FreePickBodySchema>;

// -----
// The Scans of an Account on Free: how many a UTC month takes, how
// many are left (a live Scan holds one) and when the count starts
// again. paused is true, and else left out, while new Free Accounts
// are paused and this one has not finished a Scan: it needs a paid
// plan first. Both reads below leave `free` out for an Account that
// is not on Free.
// -----
export const FreeScansSchema = z.object({
  scanLimit: z.number().int().min(1),
  scansLeft: z.number().int().min(0),
  resetsAt: z.string(),
  paused: z.boolean().optional(),
  keep: FreeKeepSchema.optional(),
});

// -----
// GET /usage/credit: the credit an account may spend on scans now,
// with the plan that grants it. balanceUsd already has the holds of
// running scans taken out. keySource is the key the plan's scans use:
// "platform" scans take credit, "account" scans run on the account's
// own Anthropic key and take none. Every field is null or zero for an
// account with no plan. scanAllowance is the most scans a UTC month
// allows, null for no limit; scans is how many the month has so far.
// profiles lists the cap and the hold of each scan profile.
// -----
export const CreditBalanceSchema = z.object({
  free: FreeScansSchema.optional(),
  profiles: z.array(ScanProfileCapSchema).optional(),
  planKey: z.string().nullable(),
  keySource: z.enum(["platform", "account"]).nullable(),
  balanceUsd: z.number(),
  monthlyCreditUsd: z.number().min(0),
  scans: z.number().int().min(0),
  scanAllowance: z.number().int().min(1).nullable(),
});

export type FreeScans = z.infer<typeof FreeScansSchema>;
export type ScanProfileCap = z.infer<typeof ScanProfileCapSchema>;
export type CreditBalance = z.infer<typeof CreditBalanceSchema>;

// -----
// GET /usage/plan: the account's plan and subscription, for the
// Plan page. plan is null for an account with none, and then status,
// source and currentPeriodEnd are null too. source "grant" is a plan
// we gave, with no Stripe behind it. carryCapUsd is the balance a
// month's credit may not push past, null when the plan grants none.
// seats counts the people in the account and the invites still
// waiting, the same count the invite limit uses. Stripe IDs and the
// plan's markup stay out on purpose.
//
// trial is the free Trial of an Account with no Subscription: null
// when it never started one (its first Scan request will) or when a
// Subscription replaced it. endsAt is when it ends, or ended. plan
// stays null on a Trial.
//
// interval "lifetime" is a Lifetime: one payment, no period end, no
// Plan change. Its status is "canceled" once the payment was refunded
// or is disputed.
// -----
export const PlanTrialSchema = z.object({ status: z.enum(TRIAL_STATUS_VALUES), endsAt: z.string() });

export const PlanDetailsSchema = z.object({
  free: FreeScansSchema.optional(),
  trial: PlanTrialSchema.nullable().optional(),
  plan: z
    .object({
      key: z.string(),
      label: z.string(),
      monthlyPriceUsd: z.number().min(0),
      yearlyPriceUsd: z.number().min(0).nullable().optional(),
      includedCreditUsd: z.number().min(0),
      carryCapUsd: z.number().min(0).nullable(),
      keySource: z.enum(SCAN_KEY_SOURCE_VALUES),
      scanAllowance: z.number().int().min(1).nullable(),
      maxMembers: z.number().int().min(1),
    })
    .nullable(),
  status: z.enum(SUBSCRIPTION_STATUS_VALUES).nullable(),
  source: z.enum(SUBSCRIPTION_SOURCE_VALUES).nullable(),
  interval: z.enum(BILLING_INTERVAL_VALUES).nullable().optional(),
  currentPeriodEnd: z.string().nullable(),
  cancelAtPeriodEnd: z.boolean().optional(),
  scans: z.number().int().min(0),
  seats: z.object({ members: z.number().int().min(0), pendingInvites: z.number().int().min(0) }),
});

export type PlanTrial = z.infer<typeof PlanTrialSchema>;
export type PlanDetails = z.infer<typeof PlanDetailsSchema>;

// -----
// POST /usage/plan/checkout and POST /usage/plan/portal: the Stripe
// page to send the browser to. Checkout starts the Subscription of
// the plan in planKey ("runner" when left out); the Billing portal
// manages the card, the invoices and the cancel. Both need the Power company:plan:manage. The Plan
// only changes when Stripe's webhook says so, never on the return.
//
// A checkout with interval "lifetime" is one payment (ADR 0020). It is
// refused when the places are sold out.
// -----
export const PlanSessionUrlSchema = z.object({ url: z.url() });

export const PlanCheckoutBodySchema = z.object({
  planKey: z.string().min(1).default(CREDIT_DEFAULT_PLAN_KEY),
  interval: z.enum(BILLING_INTERVAL_VALUES).default("month"),
});

export type PlanSessionUrl = z.infer<typeof PlanSessionUrlSchema>;
export type PlanCheckoutBody = z.infer<typeof PlanCheckoutBodySchema>;

// -----
// POST /usage/plan/change: move an Account with an active Stripe
// Subscription to another plan. The answer names the plan asked for;
// the Subscription itself only changes when Stripe's webhook says
// so. Refused with a Conflict when the target holds fewer people
// than the Account has (people plus pending invites), and for an
// Account with a Lifetime.
// -----
export const PlanChangeBodySchema = z.object({
  planKey: z.string().min(1),
  interval: z.enum(RECURRING_BILLING_INTERVAL_VALUES).optional(),
});
export const PlanChangeResultSchema = z.object({ planKey: z.string() });

export type PlanChangeBody = z.infer<typeof PlanChangeBodySchema>;
export type PlanChangeResult = z.infer<typeof PlanChangeResultSchema>;

// -----
// GET /usage/plan/offers: the plans an Account may pick, cheapest
// first. A plan the operator has marked not offered is not in it.
// lifetimePriceUsd is the one-time price; null or absent means the
// plan sells no Lifetime. A sold-out Lifetime still lists its price,
// and the checkout refuses it.
// -----
export const PlanOfferSchema = z.object({
  key: z.string(),
  label: z.string(),
  monthlyPriceUsd: z.number().min(0),
  yearlyPriceUsd: z.number().min(0).nullable().optional(),
  lifetimePriceUsd: z.number().min(0).nullable().optional(),
  includedCreditUsd: z.number().min(0),
  maxMembers: z.number().int().min(1),
});

export const PlanOffersSchema = z.array(PlanOfferSchema);

export type PlanOffer = z.infer<typeof PlanOfferSchema>;

// -----
// GET /usage/credit/entries: the account's credit history, newest
// first. amountUsd is signed: credit added is positive, credit a scan
// took is negative. A scan shows as one entry, its real charge; a
// scan still running shows its hold, until it ends. cursor is the
// nextCursor of the page before; nextCursor is null on the last page.
// -----
export const CreditEntriesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
  cursor: z.uuid().optional(),
});

export const CreditEntrySchema = z.object({
  id: z.string(),
  kind: z.enum(CREDIT_ENTRY_KIND_VALUES),
  amountUsd: z.number(),
  scanId: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
});

export const CreditEntriesSchema = z.object({
  entries: z.array(CreditEntrySchema),
  nextCursor: z.string().nullable(),
});

export type CreditEntriesQuery = z.infer<typeof CreditEntriesQuerySchema>;
export type CreditEntry = z.infer<typeof CreditEntrySchema>;
export type CreditEntries = z.infer<typeof CreditEntriesSchema>;
