import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import * as fc from "fast-check";
import { z } from "zod";
import {
  effectivePlanOf,
  freeBlockOf,
  freeOwnerRefusalOf,
  freeScansOf,
  freeWindowOf,
  scanBlockOf,
} from "#/modules/billing";
import type { PlanState } from "#/modules/billing/types";

const KINDS = ["none", "trial", "active", "past_due", "unpaid", "canceled", "incomplete"] as const;

type Kind = (typeof KINDS)[number];
type History = {
  now: number;
  kind: Kind;
  trialEndsIn: number;
  pastDueFor: number;
  enforced: boolean;
  freeSwitch: boolean;
  dayScans: number;
  paused: boolean;
  callerIsOwner: boolean;
};

const DAY = 24 * 60 * 60 * 1000;
const GRACE = 7 * DAY;
const DAY_SCANS = 5;

const NOW = Date.UTC(2026, 11, 4, 12);

const base: History = {
  now: NOW,
  kind: "active",
  trialEndsIn: DAY,
  pastDueFor: DAY,
  enforced: true,
  freeSwitch: false,
  dayScans: 0,
  paused: false,
  callerIsOwner: true,
};

const arbitrary: fc.Arbitrary<History> = fc.record({
  now: fc.oneof(
    fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2036, 0, 1) }),
    fc.constantFrom(
      Date.UTC(2026, 11, 31, 23, 59, 59, 999),
      Date.UTC(2027, 0, 1),
      Date.UTC(2028, 1, 29, 23, 59, 59, 999),
      Date.UTC(2026, 6, 31, 23, 59, 59, 999),
      Date.UTC(2026, 11, 4),
    ),
  ),
  kind: fc.constantFrom(...KINDS),
  trialEndsIn: fc.oneof(fc.integer({ min: -2 * DAY, max: 2 * DAY }), fc.constantFrom(-1, 0, 1)),
  pastDueFor: fc.oneof(fc.integer({ min: 0, max: 2 * GRACE }), fc.constantFrom(GRACE - 1, GRACE, GRACE + 1)),
  enforced: fc.boolean(),
  freeSwitch: fc.boolean(),
  dayScans: fc.nat({ max: 7 }),
  paused: fc.boolean(),
  callerIsOwner: fc.boolean(),
});

const planOf = (history: History): PlanState | null => {
  if (history.kind === "none") return null;
  const status = history.kind === "trial" ? "active" : history.kind;
  return {
    planKey: "runner",
    includedCreditUsd: 0,
    keySource: "account",
    creditMarkup: 1,
    creditBalanceUsd: 0,
    monthlyScanAllowance: null,
    hostedScansAllowed: false,
    maxMembers: 20,
    status,
    ...(history.kind === "trial" && { trialEndsAt: new Date(history.now + history.trialEndsIn) }),
    pastDueSince: history.kind === "past_due" ? new Date(history.now - history.pastDueFor) : null,
  };
};

type Answer = {
  onFree: boolean;
  codes: string[];
  scansLeft: number;
  scanLimit: number;
  paused: boolean;
  resetsAt: string;
  dayStart: string;
};

const StartSchema = z.object({ onFree: z.boolean(), code: z.string().nullable() });
const DaySchema = z.object({
  scansLeft: z.number(),
  scanLimit: z.number(),
  paused: z.boolean(),
  period: z.string().nullable(),
  resetsAt: z.string(),
  dayStart: z.string(),
});

const pad = (value: number) => String(value).padStart(2, "0");

const answerOf = (history: History): Answer => {
  const when = new Date(history.now);
  const [year, month, day] = [when.getUTCFullYear(), when.getUTCMonth(), when.getUTCDate()];
  const next = new Date(Date.UTC(year, month, day + 1));
  const onFree = history.freeSwitch && ["none", "trial", "canceled", "incomplete"].includes(history.kind);
  const codes: string[] = [];

  if (onFree) {
    if (history.paused) codes.push("FREE_PLAN_PAUSED");
    if (history.dayScans >= DAY_SCANS) codes.push("FREE_SCAN_LIMIT");
    if (!history.callerIsOwner) codes.push("FREE_OWNER_ONLY");
  } else if (history.kind === "none") {
    if (history.enforced) codes.push("NO_ACTIVE_PLAN");
  } else if (history.kind === "trial") {
    if (history.trialEndsIn <= 0) codes.push("NO_ACTIVE_PLAN");
  } else if (history.kind === "past_due") {
    if (history.pastDueFor >= GRACE) codes.push("PAYMENT_FAILED");
  } else if (history.kind === "unpaid") {
    codes.push("PAYMENT_FAILED");
  } else if (history.kind === "canceled" || history.kind === "incomplete") {
    if (history.enforced) codes.push("NO_ACTIVE_PLAN");
  }

  return {
    onFree,
    codes,
    scansLeft: Math.max(0, DAY_SCANS - history.dayScans),
    scanLimit: DAY_SCANS,
    paused: history.paused,
    resetsAt: next.toISOString(),
    dayStart: `${year}-${pad(month + 1)}-${pad(day)}T00:00:00.000Z`,
  };
};

oracleProperty<History, Answer>({
  id: "scan-start-plan",
  law: {
    statement:
      "With the Free switch on, an Account with no Subscription, a Trial, or a canceled or incomplete Subscription is on Free; past due and unpaid never are. On Free: a pause, 5 Scans used in the UTC day (succeeded, queued or running), or a caller who is not the Account owner refuse the start, and the count resets at the next UTC midnight. Off Free: no Plan, or a canceled or incomplete Subscription, is refused with NO_ACTIVE_PLAN when billing is enforced and allowed when it is not, a Trial that has ended (the exact instant of its end date counts as ended) with NO_ACTIVE_PLAN, an unpaid Plan with PAYMENT_FAILED, a past-due Plan with PAYMENT_FAILED once 7 days have passed since it went past due; the owner rule does not apply. Each refusal carries the code of a rule that applies.",
    authority:
      "docs/adr/0041-free-for-the-owner-team-for-the-people.md; docs/adr/0030-free-plan-replaces-the-trial.md; docs/adr/0025-plans-credit-holds-and-budgets.md: Who may start a Scan, The Trial; apps/elise-engine-api/GLOSSARY.md: Free, Trial, Plan, Account owner",
    limits:
      "Not a past-due Plan with no past-due time, which code wins when several rules apply, the Scan counts a database query returns, how the caller is found to be the owner, or the order the start handler runs them in.",
  },
  owns: [
    "src/modules/billing/utils/billing-utils.ts#scanBlockOf",
    "src/modules/billing/utils/free-utils.ts#isOnFree",
    "src/modules/billing/utils/free-utils.ts#effectivePlanOf",
    "src/modules/billing/utils/free-utils.ts#freeWindowOf",
    "src/modules/billing/utils/free-utils.ts#freeOwnerRefusalOf",
    "src/modules/billing/utils/free-utils.ts#freeScansOf",
    "src/modules/billing/utils/free-utils.ts#freeBlockOf",
  ],
  histories: {
    arbitrary,
    runs: 300,
    fixedSeeds: [1],
    fixed: [
      { name: "active", history: base },
      { name: "no plan, enforced", history: { ...base, kind: "none" } },
      { name: "no plan, not enforced", history: { ...base, kind: "none", enforced: false } },
      { name: "trial running", history: { ...base, kind: "trial", trialEndsIn: 1 } },
      { name: "trial ended a moment ago", history: { ...base, kind: "trial", trialEndsIn: -1 } },
      { name: "trial ends this instant", history: { ...base, kind: "trial", trialEndsIn: 0 } },
      {
        name: "trial ends this instant, not enforced",
        history: { ...base, kind: "trial", trialEndsIn: 0, enforced: false },
      },
      { name: "ended trial, not enforced", history: { ...base, kind: "trial", trialEndsIn: -1, enforced: false } },
      { name: "past due inside the grace", history: { ...base, kind: "past_due", pastDueFor: GRACE - 1 } },
      { name: "past due exactly at the grace", history: { ...base, kind: "past_due", pastDueFor: GRACE } },
      { name: "past due after the grace", history: { ...base, kind: "past_due", pastDueFor: GRACE + 1 } },
      { name: "unpaid", history: { ...base, kind: "unpaid", enforced: false } },
      { name: "canceled", history: { ...base, kind: "canceled" } },
      { name: "canceled, not enforced", history: { ...base, kind: "canceled", enforced: false } },
      { name: "incomplete", history: { ...base, kind: "incomplete" } },
      { name: "incomplete, not enforced", history: { ...base, kind: "incomplete", enforced: false } },
      { name: "free, no plan", history: { ...base, kind: "none", freeSwitch: true } },
      { name: "free, running trial", history: { ...base, kind: "trial", freeSwitch: true } },
      { name: "free, canceled", history: { ...base, kind: "canceled", freeSwitch: true } },
      { name: "free, incomplete", history: { ...base, kind: "incomplete", freeSwitch: true } },
      { name: "past due is not free", history: { ...base, kind: "past_due", freeSwitch: true, dayScans: 5 } },
      { name: "unpaid is not free", history: { ...base, kind: "unpaid", freeSwitch: true, dayScans: 5 } },
      {
        name: "active is not free, so no owner is asked",
        history: { ...base, freeSwitch: true, dayScans: 5, callerIsOwner: false },
      },
      { name: "four scans used today", history: { ...base, kind: "none", freeSwitch: true, dayScans: 4 } },
      { name: "five scans used today", history: { ...base, kind: "none", freeSwitch: true, dayScans: 5 } },
      { name: "paused", history: { ...base, kind: "none", freeSwitch: true, paused: true } },
      {
        name: "free, another person than the owner",
        history: { ...base, kind: "none", freeSwitch: true, callerIsOwner: false },
      },
      {
        name: "free, ended plan, another person than the owner",
        history: { ...base, kind: "canceled", freeSwitch: true, callerIsOwner: false },
      },
      {
        name: "last day of the year",
        history: { ...base, kind: "none", freeSwitch: true, now: Date.UTC(2026, 11, 31, 23, 59, 59, 999) },
      },
      {
        name: "first moment of a year",
        history: { ...base, kind: "none", freeSwitch: true, now: Date.UTC(2027, 0, 1) },
      },
      {
        name: "leap day",
        history: { ...base, kind: "none", freeSwitch: true, now: Date.UTC(2028, 1, 29, 23, 59, 59, 999) },
      },
    ],
  },
  model: answerOf,
  driver: (history, observe) => {
    try {
      const now = new Date(history.now);
      const { onFree, plan } = effectivePlanOf({ FREE_PLAN: history.freeSwitch ? "true" : "false" }, planOf(history));
      const use = { dayScans: history.dayScans, heldByPause: history.paused };
      const refusal =
        (onFree ? null : scanBlockOf(plan, history.enforced, now)) ??
        (onFree ? freeOwnerRefusalOf(history.callerIsOwner) : null) ??
        (onFree ? freeBlockOf(use) : null);
      const window = freeWindowOf(now);
      observe("start", { onFree, code: refusal?.code ?? null });
      const scans = freeScansOf(use, now);
      observe("day", {
        scansLeft: scans.scansLeft,
        scanLimit: scans.scanLimit,
        paused: scans.paused === true,
        period: scans.period ?? null,
        resetsAt: scans.resetsAt,
        dayStart: window.dayStart.toISOString(),
      });
    } catch (error) {
      observe("threw", String(error));
    }
  },
  check: (_, seen, expected) => {
    if (seen[0]?.checkpoint === "threw")
      return violation("threw", "the rules answer without throwing", "the rules answer without throwing", {
        actual: seen[0].value,
        expected: null,
      });
    const startRead = StartSchema.safeParse(seen[0]?.value);
    const dayRead = DaySchema.safeParse(seen[1]?.value);
    if (!startRead.success || !dayRead.success)
      return violation(
        "start",
        "the rules answer in the shape callers read",
        "the rules answer in the shape callers read",
        {
          actual: [seen[0]?.value, seen[1]?.value],
          expected: expected,
        },
      );
    const start = startRead.data;
    const day = dayRead.data;
    const owed = expected.codes;
    return (
      differs("start", "an Account is on Free when the written rule says so", start.onFree, expected.onFree) ??
      differs(
        "start",
        "a start is refused exactly when a written rule refuses it",
        start.code !== null,
        owed.length > 0,
      ) ??
      (start.code === null || owed.includes(start.code)
        ? undefined
        : violation(
            "start",
            "a refusal carries the code of a rule that applies",
            "a refusal carries the code of a rule that applies",
            {
              actual: start.code,
              expected: owed,
            },
          )) ??
      differs(
        "day",
        "the day is counted in UTC and resets at the next UTC midnight",
        [day.dayStart, day.resetsAt],
        [expected.dayStart, expected.resetsAt],
      ) ??
      differs(
        "day",
        "Free has 5 Scans a day",
        [day.scanLimit, day.scansLeft, day.period],
        [expected.scanLimit, expected.scansLeft, "day"],
      ) ??
      differs("day", "a pause is shown", day.paused, expected.paused) ??
      pass
    );
  },
  calibrations: [
    {
      name: "a refused start turned into an allowed one is rejected",
      law: "a start is refused exactly when a written rule refuses it",
      history: { fixed: "unpaid" },
      corrupt: (trace) =>
        trace.map((seen) => (seen.checkpoint === "start" ? { ...seen, value: { onFree: false, code: null } } : seen)),
    },
    {
      name: "the wrong code is rejected",
      law: "a refusal carries the code of a rule that applies",
      history: { fixed: "unpaid" },
      corrupt: (trace) =>
        trace.map((seen) =>
          seen.checkpoint === "start" ? { ...seen, value: { onFree: false, code: "NO_ACTIVE_PLAN" } } : seen,
        ),
    },
    {
      name: "a day that starts in local time is rejected",
      law: "the day is counted in UTC and resets at the next UTC midnight",
      history: { fixed: "first moment of a year" },
      corrupt: (trace) =>
        trace.map((seen) =>
          seen.checkpoint === "day"
            ? { ...seen, value: { ...DaySchema.parse(seen.value), dayStart: "2026-12-31T00:00:00.000Z" } }
            : seen,
        ),
    },
  ],
});
