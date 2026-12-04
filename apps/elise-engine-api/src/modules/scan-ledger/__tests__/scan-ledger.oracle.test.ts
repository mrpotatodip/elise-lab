import { differs, oracleProperty, pass, useOracleClock, violation, type Observation } from "@tanstack/oracles";
import { Effect } from "effect";
import * as fc from "fast-check";
import { afterAll, beforeAll, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { scanFindings, scans } from "@repo/db-elise/schema";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { neonScanRepo } from "#/__tests__/keyed-test-deps";
import { stopScanEffect } from "#/modules/scan-ledger";

type Account = 0 | 1;
type Kind = "create" | "heartbeat" | "advance" | "succeed" | "fail" | "stop" | "usage";
type Action = { kind: Kind; by: Account; scan: number } | { kind: "wait"; minutes: number };
type History = Action[];
type Plan = { actions: Action[] };

type Status = "queued" | "running" | "succeeded" | "failed" | "stopped";
type Row = { account: Account; status: Status; step: string | null; findings: number; spend: number | null };
type Outcome = "ok" | "created" | "conflict" | "stopped" | "ended" | "missing";

const STEPS = ["cloning", "auditing", "saving"] as const;
const stepAfter = (step: string | null) =>
  STEPS[Math.min(step === null ? 0 : STEPS.findIndex((known) => known === step) + 1, STEPS.length - 1)];
const STALL_MINUTES = 30;
const COST_PER_SAVE = 0.25;

type Sim = Row & { beat: number };

const isLive = ({ status }: Sim) => status === "queued" || status === "running";

const hasStalled = (scan: Sim, now: number) => isLive(scan) && now - scan.beat > STALL_MINUTES;

type Simulation = { kept: Action[]; rows: Row[][]; outcomes: Outcome[] };

const simulate = (history: History): Simulation => {
  const sims: Sim[] = [];
  const kept: Action[] = [];
  const rows: Row[][] = [[]];
  const outcomes: Outcome[] = [];
  let now = 0;
  let saves = 0;
  const snapshot = () =>
    sims.map(({ account, status, step, findings, spend }) => ({ account, status, step, findings, spend }));
  for (const action of history) {
    let outcome: Outcome = "ok";
    if (action.kind === "wait") now += action.minutes;
    else if (action.kind === "create") {
      const live = sims.find((scan) => scan.account === action.by && isLive(scan));
      if (live && !hasStalled(live, now)) outcome = "conflict";
      else {
        if (live) Object.assign(live, { status: "failed", step: null, findings: 0 });
        sims.push({ account: action.by, status: "queued", step: null, findings: 0, spend: null, beat: now });
        outcome = "created";
      }
    } else {
      const target = sims[action.scan % Math.max(sims.length, 1)];
      if (!target) continue;
      const own = target.account === action.by;
      if (own && hasStalled(target, now)) continue;
      const live = own && isLive(target);
      if (action.kind === "stop") outcome = !own ? "missing" : live ? "stopped" : "ended";
      if (live) {
        target.beat = now;
        if (action.kind === "advance") {
          target.status = "running";
          target.step = stepAfter(target.step);
          target.findings += 1;
        }
        if (action.kind === "succeed") Object.assign(target, { status: "succeeded", step: null });
        if (action.kind === "fail" || action.kind === "stop")
          Object.assign(target, { status: action.kind === "fail" ? "failed" : "stopped", step: null, findings: 0 });
      }
      if (own && action.kind === "usage") target.spend = ++saves * COST_PER_SAVE;
    }
    kept.push(action);
    rows.push(snapshot());
    if (action.kind === "create" || action.kind === "stop") outcomes.push(outcome);
  }
  return { kept, rows, outcomes };
};

const actionArbitrary: fc.Arbitrary<Action> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("create" as const),
      by: fc.constantFrom<Account>(0, 1),
      scan: fc.constant(0),
    }),
  },
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constantFrom<Kind>("heartbeat", "advance", "succeed", "fail", "stop", "usage"),
      by: fc.constantFrom<Account>(0, 0, 0, 1),
      scan: fc.nat({ max: 3 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant("wait" as const), minutes: fc.constantFrom(1, 10, 29, 30, 31) }),
  },
);

const step = (kind: Kind, scan = 0, by: Account = 0): Action => ({ kind, by, scan });
const wait = (minutes: number): Action => ({ kind: "wait", minutes });

const FIXED: { name: string; history: History }[] = [
  {
    name: "the first end state wins",
    history: [
      step("create"),
      step("advance"),
      step("succeed"),
      step("fail"),
      step("stop"),
      step("advance"),
      step("heartbeat"),
      step("succeed"),
    ],
  },
  {
    name: "a late failure keeps the Findings of a succeeded Scan",
    history: [step("create"), step("advance"), step("advance"), step("succeed"), step("fail")],
  },
  {
    name: "a failed Scan keeps no Findings",
    history: [step("create"), step("advance"), step("fail"), step("advance")],
  },
  {
    name: "a stopped Scan keeps no Findings",
    history: [step("create"), step("advance"), step("stop"), step("succeed")],
  },
  {
    name: "a second Scan is refused while the first lives",
    history: [step("create"), step("create"), step("advance"), step("create")],
  },
  {
    name: "a Repo is free again after a Scan ends",
    history: [step("create"), step("succeed"), step("create"), step("fail"), step("create")],
  },
  { name: "exactly the window is still alive", history: [step("create"), wait(30), step("create")] },
  {
    name: "past the window the next request closes it",
    history: [step("create"), step("advance"), wait(31), step("create")],
  },
  {
    name: "a heartbeat keeps a Scan alive",
    history: [step("create"), wait(29), step("heartbeat"), wait(29), step("create")],
  },
  {
    name: "a status write keeps a Scan alive",
    history: [step("create"), wait(29), step("advance"), wait(29), step("create")],
  },
  {
    name: "spend is saved after every end state",
    history: [
      step("create"),
      step("usage"),
      step("succeed"),
      step("usage"),
      step("create"),
      step("stop", 1),
      step("usage", 1),
    ],
  },
  { name: "spend is saved on a failed Scan", history: [step("create"), step("fail"), step("usage")] },
  {
    name: "another Account changes nothing",
    history: [
      step("create"),
      step("create", 0, 1),
      step("advance", 0, 1),
      step("heartbeat", 0, 1),
      step("usage", 0, 1),
      step("fail", 0, 1),
      step("stop", 0, 1),
      step("succeed", 0, 1),
      step("create", 0, 1),
    ],
  },
  {
    name: "another Account cannot keep a Scan alive",
    history: [step("create"), wait(29), step("heartbeat", 0, 1), step("advance", 0, 1), wait(29), step("create")],
  },
  {
    name: "a Stop answers not found, stopped or ended as the rules say",
    history: [step("create"), step("stop", 0, 1), step("stop"), step("stop"), step("create", 0, 1), step("stop", 1, 1)],
  },
  {
    name: "a stop of an ended Scan keeps its Findings",
    history: [step("create"), step("advance"), step("succeed"), step("stop"), step("usage")],
  },
  {
    name: "each Account has its own live Scan",
    history: [step("create"), step("create", 0, 1), step("stop"), step("create")],
  },
];

let test: TestDb;
let runs = 0;

beforeAll(async () => {
  test = await openTestDb();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterAll(async () => {
  vi.restoreAllMocks();
  await test.close();
});

const usageOf = (cost: number) => ({
  inputTokens: 1,
  outputTokens: 2,
  cacheReadTokens: 3,
  cacheWriteTokens: 4,
  costUsd: cost,
  turns: 5,
  durationMs: 6,
});

const orFailure = <A>(effect: Effect.Effect<A, { _tag: string }>, success: (value: A) => string) =>
  Effect.runPromise(effect.pipe(Effect.match({ onSuccess: success, onFailure: (error) => error._tag })));

const readRows = async (ids: { id: string; account: Account }[], accountIds: string[]): Promise<Row[]> => {
  const stored = await test.raw
    .select()
    .from(scans)
    .where(
      inArray(
        scans.id,
        ids.map(({ id }) => id),
      ),
    );
  const findings = await test.raw
    .select({ scanId: scanFindings.scanId })
    .from(scanFindings)
    .where(inArray(scanFindings.tenantId, accountIds));
  return ids.map(({ id, account }) => {
    const row = stored.find((scan) => scan.id === id);
    if (!row) throw new Error(`scan ${id} was not stored`);
    return {
      account,
      // SAFETY: the ledger writes only the five states of Status.
      status: row.status as Status,
      step: row.step,
      findings: findings.filter((finding) => finding.scanId === id).length,
      spend: row.costUsd === null ? null : Number(row.costUsd),
    };
  });
};

oracleProperty<History, { rows: Row[][]; outcomes: Outcome[] }, Plan>({
  id: "scan-ledger-ended-and-live",
  law: {
    statement:
      "Once a Scan has succeeded, failed or stopped, its status, step and Findings never change; only spend may still be saved. A Stopped or failed Scan keeps no Findings. A Repo has at most one live Scan: a Scan whose last sign of life is more than 30 minutes old no longer blocks it, and the next create closes it as failed. A write or Stop by one Account never reaches a Scan of another.",
    authority:
      "docs/adr/0021-ended-and-stalled-scans.md: The rule, A new Scan closes a Stalled Scan; apps/elise-engine-api/GLOSSARY.md: Stopped Scan, Live Finding",
    limits:
      "One Repo per Account, one request at a time (races stay with #577). No credit hold, no Runner job, no Resume and no stall of a Scan nobody closed: those are #734 or undecided. Reads stored rows, not the Scan's answer from get.",
  },
  owns: [
    "src/modules/scan-ledger/queries/scan-ledger-queries.ts#neonScanRepo",
    "src/modules/scan-ledger/queries/scan-ledger-queries.ts#stopScanEffect",
  ],
  histories: {
    arbitrary: fc.array(actionArbitrary, { maxLength: 10 }),
    runs: 40,
    fixedSeeds: [1],
    fixed: FIXED,
  },
  resolve: (history) => ({ actions: simulate(history).kept }),
  model: ({ actions }) => {
    const { rows, outcomes } = simulate(actions);
    return { rows, outcomes };
  },
  driver: async ({ actions }, observe) => {
    const run = ++runs;
    const accountIds = [
      (await seedTenant(test, `ledger-${run}-a`)).tenantId,
      (await seedTenant(test, `ledger-${run}-b`)).tenantId,
    ];
    const repo = neonScanRepo(test.http);
    const url = "https://github.com/octocat/ledger";
    const repoIds = await Promise.all(
      accountIds.map(async (id) => (await Effect.runPromise(repo.ensureRepo(id, url))).id),
    );
    const made: { id: string; account: Account }[] = [];
    const outcomes: string[] = [];
    let saved = 0;
    let found = 0;
    const clock = useOracleClock();
    try {
      observe("rows", []);
      for (const action of actions) {
        if (action.kind === "wait") vi.advanceTimersByTime(action.minutes * 60_000);
        else if (action.kind === "create") {
          const id = `o${run}-${made.length}`;
          const params = {
            scanId: id,
            accountId: accountIds[action.by],
            repo: url,
            options: {
              skill: "full" as const,
              model: "claude-haiku-5-5" as const,
              effort: "low" as const,
              profile: "quick" as const,
              maxBudgetUsd: 1,
            },
            createdAt: new Date().toISOString(),
          };
          const outcome = await orFailure(repo.create(params, repoIds[action.by], Date.now()), () => "created");
          outcomes.push(outcome === "created" ? "created" : outcome === "Conflict" ? "conflict" : outcome);
          if (outcome === "created") {
            await test.raw.update(scans).set({ updatedAt: new Date() }).where(eq(scans.id, id));
            made.push({ id, account: action.by });
          }
        } else if (made.length > 0) {
          const target = made[action.scan % made.length];
          const acting = accountIds[action.by];
          if (action.kind === "heartbeat") await Effect.runPromise(repo.heartbeat(acting, target.id));
          if (action.kind === "advance") {
            const [before] = await test.raw
              .select({ step: scans.step, status: scans.status })
              .from(scans)
              .where(eq(scans.id, target.id));
            const next = stepAfter(before.step);
            await Effect.runPromise(repo.mark(acting, target.id, { status: "running", step: next }));
            if (target.account === action.by && (before.status === "queued" || before.status === "running"))
              await test.raw.insert(scanFindings).values({
                tenantId: acting,
                scanId: target.id,
                findingId: `F-${++found}`,
                title: "live finding",
                class: "injection",
                severity: "high",
                status: "confirmed",
                fingerprint: `fp-${target.id}-${found}`,
              });
          }
          if (action.kind === "succeed")
            await Effect.runPromise(repo.mark(acting, target.id, { status: "succeeded", error: null }));
          if (action.kind === "fail")
            await Effect.runPromise(repo.mark(acting, target.id, { status: "failed", error: "boom" }));
          if (action.kind === "usage" && target.account === action.by)
            await Effect.runPromise(repo.mark(acting, target.id, { usage: usageOf(++saved * COST_PER_SAVE) }));
          if (action.kind === "stop") {
            outcomes.push(
              await orFailure(stopScanEffect(test.http, acting, target.id, new Date()), () => "stopped").then((tag) =>
                tag === "NotFound" ? "missing" : tag === "Conflict" ? "ended" : tag,
              ),
            );
          }
        }
        observe("rows", await readRows(made, accountIds));
      }
      observe("outcomes", outcomes);
    } finally {
      clock.release();
    }
  },
  check: ({ actions }, seen, expected) => {
    // SAFETY: the driver observes "rows" only as the Row[] that readRows returns.
    const states = seen.filter(({ checkpoint }) => checkpoint === "rows").map(({ value }) => value as Row[]);
    const outcomes = seen.find(({ checkpoint }) => checkpoint === "outcomes")?.value;
    return (
      differs("outcomes", "create and stop answer as the rules say", outcomes, expected.outcomes) ??
      oneLivePerRepo(states) ??
      endedStayEnded(states) ??
      otherAccountsUntouched(actions, states) ??
      differs("rows", "the stored rows follow ADR 0021", states, expected.rows) ??
      pass
    );
  },
  calibrations: [
    {
      name: "a succeeded Scan that later reads failed is rejected",
      law: "an Ended Scan keeps its status, step and Findings",
      history: { fixed: "a late failure keeps the Findings of a succeeded Scan" },
      corrupt: (trace) => withRowsFrom(trace, trace.length - 2, (row) => ({ ...row, status: "failed", findings: 0 })),
    },
    {
      name: "a second live Scan in a Repo is rejected",
      law: "a Repo has at most one live Scan",
      history: { fixed: "a second Scan is refused while the first lives" },
      corrupt: (trace) =>
        trace.map((seen, index) =>
          index === trace.length - 2 && Array.isArray(seen.value)
            ? {
                ...seen,
                value: [...seen.value, { account: 0, status: "queued", step: null, findings: 0, spend: null }],
              }
            : seen,
        ),
    },
    {
      name: "a Scan changed by another Account is rejected",
      law: "an action never reaches another Account",
      history: { fixed: "another Account changes nothing" },
      corrupt: (trace) => withRowsFrom(trace, 4, (row) => (row.account === 0 ? { ...row, step: "saving" } : row)),
    },
    {
      name: "a stopped Scan that keeps a Finding is rejected",
      law: "the stored rows follow ADR 0021",
      history: { fixed: "a stopped Scan keeps no Findings" },
      corrupt: (trace) => withRowsFrom(trace, 3, (row) => (row.status === "stopped" ? { ...row, findings: 1 } : row)),
    },
  ],
});

function withRowsFrom(trace: ReadonlyArray<Observation>, from: number, change: (row: Row) => Row) {
  return trace.map((seen, index) =>
    index >= from && seen.checkpoint === "rows" && Array.isArray(seen.value)
      ? { ...seen, value: seen.value.map(change) }
      : seen,
  );
}

const isLiveRow = ({ status }: Row) => status === "queued" || status === "running";

function oneLivePerRepo(states: Row[][]) {
  for (const rows of states)
    for (const account of [0, 1])
      if (rows.filter((row) => row.account === account && isLiveRow(row)).length > 1)
        return violation("rows", "a Repo has two live Scans", "a Repo has at most one live Scan");
}

function endedStayEnded(states: Row[][]) {
  for (let at = 1; at < states.length; at++) {
    const changed = states[at - 1].findIndex((before, index) => {
      const after = states[at][index];
      return (
        !isLiveRow(before) &&
        (before.status !== after.status || before.step !== after.step || before.findings !== after.findings)
      );
    });
    if (changed !== -1)
      return violation(
        "rows",
        `Ended Scan ${changed} changed at step ${at}`,
        "an Ended Scan keeps its status, step and Findings",
        {
          actual: states[at][changed],
          expected: states[at - 1][changed],
        },
      );
  }
}

function otherAccountsUntouched(actions: Action[], states: Row[][]) {
  for (let at = 0; at < actions.length; at++) {
    const action = actions[at];
    if (action.kind === "wait" || action.kind === "create") continue;
    const rows = states[at + 1];
    const touched = rows.findIndex(
      (row, index) => row.account !== action.by && JSON.stringify(row) !== JSON.stringify(states[at][index]),
    );
    if (touched !== -1)
      return violation(
        "rows",
        `Account ${action.by} changed a Scan of another Account`,
        "an action never reaches another Account",
      );
  }
}
