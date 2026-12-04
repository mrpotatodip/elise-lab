import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import * as fc from "fast-check";
import { z } from "zod";
import {
  effectivePlanOf,
  freeBlockOf,
  freeKeepOf,
  freePickRefusalOf,
  freeScansOf,
  freeWindowOf,
  scanBlockOf,
} from "#/modules/billing";
import type { PlanState } from "#/modules/billing/types";

const KINDS = ["none", "trial", "active", "past_due", "unpaid", "canceled", "incomplete"] as const;
const IDS = ["r0", "r1", "r2", "r3"] as const;

type Kind = (typeof KINDS)[number];
type Id = (typeof IDS)[number];
type Held = { repos: number; runners: number; pickedRepo: Id | null; pickedRunner: Id | null };
type History = {
  now: number;
  kind: Kind;
  trialEndsIn: number;
  pastDueFor: number;
  enforced: boolean;
  freeSwitch: boolean;
  monthScans: number;
  startsToday: number;
  paused: boolean;
  held: Held;
  wantedRepo: Id;
  wantedRunner: Id;
};

const DAY = 24 * 60 * 60 * 1000;
const GRACE = 7 * DAY;
const MONTH_SCANS = 3;
const DAY_STARTS = 10;
const PLACES = 1;

const NOW = Date.UTC(2026, 11, 4, 12);

const base: History = {
  now: NOW,
  kind: "active",
  trialEndsIn: DAY,
  pastDueFor: DAY,
  enforced: true,
  freeSwitch: false,
  monthScans: 0,
  startsToday: 0,
  paused: false,
  held: { repos: 1, runners: 1, pickedRepo: null, pickedRunner: null },
  wantedRepo: "r0",
  wantedRunner: "r0",
};

const heldIds = (count: number): string[] => IDS.slice(0, count);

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
  monthScans: fc.nat({ max: 5 }),
  startsToday: fc.nat({ max: 12 }),
  paused: fc.boolean(),
  held: fc.record({
    repos: fc.nat({ max: 3 }),
    runners: fc.nat({ max: 3 }),
    pickedRepo: fc.option(fc.constantFrom(...IDS), { nil: null }),
    pickedRunner: fc.option(fc.constantFrom(...IDS), { nil: null }),
  }),
  wantedRepo: fc.constantFrom(...IDS),
  wantedRunner: fc.constantFrom(...IDS),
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
  keep: { repoId?: string | null; runnerId?: string | null };
  resetsAt: string;
  monthStart: string;
  dayStart: string;
};

const StartSchema = z.object({ onFree: z.boolean(), code: z.string().nullable() });
const MonthSchema = z.object({
  scansLeft: z.number(),
  scanLimit: z.number(),
  paused: z.boolean(),
  keep: z.object({ repoId: z.string().nullable().optional(), runnerId: z.string().nullable().optional() }),
  resetsAt: z.string(),
  monthStart: z.string(),
  dayStart: z.string(),
});

const pad = (value: number) => String(value).padStart(2, "0");

const answerOf = (history: History): Answer => {
  const when = new Date(history.now);
  const [year, month, day] = [when.getUTCFullYear(), when.getUTCMonth() + 1, when.getUTCDate()];
  const next = month === 12 ? `${year + 1}-01` : `${year}-${pad(month + 1)}`;
  const onFree = history.freeSwitch && ["none", "trial", "canceled", "incomplete"].includes(history.kind);
  const codes: string[] = [];
  const keep: Answer["keep"] = {};

  if (onFree) {
    if (history.paused) codes.push("FREE_PLAN_PAUSED");
    if (history.monthScans >= MONTH_SCANS) codes.push("FREE_SCAN_LIMIT");
    if (history.startsToday >= DAY_STARTS) codes.push("FREE_DAILY_START_LIMIT");
    const places = [
      {
        key: "repoId" as const,
        held: history.held.repos,
        picked: history.held.pickedRepo,
        wanted: history.wantedRepo,
        ids: heldIds(history.held.repos),
      },
      {
        key: "runnerId" as const,
        held: history.held.runners,
        picked: history.held.pickedRunner,
        wanted: history.wantedRunner,
        ids: heldIds(history.held.runners),
      },
    ];
    for (const { key, held, picked, wanted, ids } of places) {
      if (held <= PLACES) continue;
      const stillHeld = picked !== null && ids.includes(picked);
      keep[key] = stillHeld ? picked : null;
      if (!stillHeld) codes.push("FREE_PICK_NEEDED");
      else if (picked !== wanted) codes.push("FREE_NOT_PICKED");
    }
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
    scansLeft: Math.max(0, MONTH_SCANS - history.monthScans),
    scanLimit: MONTH_SCANS,
    paused: history.paused,
    keep,
    resetsAt: `${next}-01T00:00:00.000Z`,
    monthStart: `${year}-${pad(month)}-01T00:00:00.000Z`,
    dayStart: `${year}-${pad(month)}-${pad(day)}T00:00:00.000Z`,
  };
};

oracleProperty<History, Answer>({
  id: "scan-start-plan",
  law: {
    statement:
      "With the Free switch on, an Account with no Subscription, a Trial, or a canceled or incomplete Subscription is on Free; past due and unpaid never are. On Free: a pause, 3 Scans used in the UTC month, or 10 starts used in the UTC day refuse the start, and an Account holding more than 1 Repo (or Runner) starts only on the picked one, with FREE_PICK_NEEDED when no held one is picked and FREE_NOT_PICKED for another. Off Free: no Plan, or a canceled or incomplete Subscription, is refused with NO_ACTIVE_PLAN when billing is enforced and allowed when it is not, a Trial that has ended (the exact instant of its end date counts as ended) with NO_ACTIVE_PLAN, an unpaid Plan with PAYMENT_FAILED, a past-due Plan with PAYMENT_FAILED once 7 days have passed since it went past due. Each refusal carries the code of a rule that applies.",
    authority:
      "docs/adr/0030-free-plan-replaces-the-trial.md; docs/adr/0025-plans-credit-holds-and-budgets.md: Who may start a Scan, The Trial; apps/elise-engine-api/GLOSSARY.md: Free, Trial, Plan",
    limits:
      "Not a past-due Plan with no past-due time, which code wins when several rules apply, the Scan counts a database query returns, or the order the start handler runs them in.",
  },
  owns: [
    "src/modules/billing/utils/billing-utils.ts#scanBlockOf",
    "src/modules/billing/utils/free-utils.ts#isOnFree",
    "src/modules/billing/utils/free-utils.ts#effectivePlanOf",
    "src/modules/billing/utils/free-utils.ts#freeWindowOf",
    "src/modules/billing/utils/free-utils.ts#freeKeepOf",
    "src/modules/billing/utils/free-utils.ts#freePickRefusalOf",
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
      { name: "past due is not free", history: { ...base, kind: "past_due", freeSwitch: true, monthScans: 5 } },
      { name: "unpaid is not free", history: { ...base, kind: "unpaid", freeSwitch: true, monthScans: 5 } },
      { name: "active is not free", history: { ...base, freeSwitch: true, monthScans: 5, startsToday: 12 } },
      { name: "two scans used", history: { ...base, kind: "none", freeSwitch: true, monthScans: 2 } },
      { name: "three scans used", history: { ...base, kind: "none", freeSwitch: true, monthScans: 3 } },
      { name: "nine starts today", history: { ...base, kind: "none", freeSwitch: true, startsToday: 9 } },
      { name: "ten starts today", history: { ...base, kind: "none", freeSwitch: true, startsToday: 10 } },
      { name: "paused", history: { ...base, kind: "none", freeSwitch: true, paused: true } },
      {
        name: "two repos, picked one wanted",
        history: {
          ...base,
          kind: "none",
          freeSwitch: true,
          held: { repos: 2, runners: 1, pickedRepo: "r1", pickedRunner: null },
          wantedRepo: "r1",
        },
      },
      {
        name: "two repos, another wanted",
        history: {
          ...base,
          kind: "none",
          freeSwitch: true,
          held: { repos: 2, runners: 1, pickedRepo: "r1", pickedRunner: null },
          wantedRepo: "r0",
        },
      },
      {
        name: "two repos, none picked",
        history: {
          ...base,
          kind: "none",
          freeSwitch: true,
          held: { repos: 2, runners: 1, pickedRepo: null, pickedRunner: null },
        },
      },
      {
        name: "two runners, the pick was removed",
        history: {
          ...base,
          kind: "none",
          freeSwitch: true,
          held: { repos: 1, runners: 2, pickedRepo: null, pickedRunner: "r3" },
          wantedRunner: "r3",
        },
      },
      {
        name: "two runners, picked one wanted",
        history: {
          ...base,
          kind: "none",
          freeSwitch: true,
          held: { repos: 1, runners: 2, pickedRepo: null, pickedRunner: "r0" },
        },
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
      const use = { monthScans: history.monthScans, startsToday: history.startsToday, heldByPause: history.paused };
      const keep = onFree
        ? freeKeepOf({
            repoIds: heldIds(history.held.repos),
            runnerIds: heldIds(history.held.runners),
            pickedRepoId: history.held.pickedRepo,
            pickedRunnerId: history.held.pickedRunner,
          })
        : {};
      const refusal =
        (onFree ? null : scanBlockOf(plan, history.enforced, now)) ??
        (onFree ? freeBlockOf(use) : null) ??
        freePickRefusalOf(keep.runnerId, history.wantedRunner) ??
        freePickRefusalOf(keep.repoId, history.wantedRepo);
      const window = freeWindowOf(now);
      observe("start", { onFree, code: refusal?.code ?? null });
      const scans = freeScansOf(use, now, keep);
      observe("month", {
        scansLeft: scans.scansLeft,
        scanLimit: scans.scanLimit,
        paused: scans.paused === true,
        keep: scans.keep ?? {},
        resetsAt: scans.resetsAt,
        monthStart: window.monthStart.toISOString(),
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
    const monthRead = MonthSchema.safeParse(seen[1]?.value);
    if (!startRead.success || !monthRead.success)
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
    const month = monthRead.data;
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
        "month",
        "the month and the day are counted in UTC",
        [month.monthStart, month.dayStart, month.resetsAt],
        [expected.monthStart, expected.dayStart, expected.resetsAt],
      ) ??
      differs(
        "month",
        "Free has 3 Scans a month",
        [month.scanLimit, month.scansLeft],
        [expected.scanLimit, expected.scansLeft],
      ) ??
      differs("month", "a pause is shown", month.paused, expected.paused) ??
      differs("month", "the kept Repo and Runner are the picked ones", month.keep, expected.keep) ??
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
      name: "a month that starts in local time is rejected",
      law: "the month and the day are counted in UTC",
      history: { fixed: "first moment of a year" },
      corrupt: (trace) =>
        trace.map((seen) =>
          seen.checkpoint === "month"
            ? { ...seen, value: { ...MonthSchema.parse(seen.value), monthStart: "2026-12-01T00:00:00.000Z" } }
            : seen,
        ),
    },
  ],
});
