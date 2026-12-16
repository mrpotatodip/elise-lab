import { differs, oracleProperty, pass, useOracleClock, violation, type Observation } from "@tanstack/oracles";
import { Effect } from "effect";
import * as fc from "fast-check";
import { afterAll, beforeAll, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { scanFindings, scanRunnerJobs, scans, tenantCreditLedger, tenantRunners } from "@repo/db-elise/schema";
import { resumeRefusalOf } from "#/modules/scans/utils";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { neonScanRepo } from "#/__tests__/keyed-test-deps";
import { stopScanEffect } from "#/modules/scan-ledger";

type Account = 0 | 1;
type Kind =
  | "create"
  | "createCloud"
  | "heartbeat"
  | "advance"
  | "succeed"
  | "fail"
  | "failSpent"
  | "stop"
  | "usage"
  | "resume";
type Action = { kind: Kind; by: Account; scan: number } | { kind: "wait"; minutes: number };
type History = Action[];
type Plan = { actions: Action[] };

type Status = "queued" | "running" | "succeeded" | "failed" | "stopped";
type Row = {
  account: Account;
  status: Status;
  step: string | null;
  findings: number;
  spend: number | null;
  job: "none" | "open" | "cancelled" | null;
  credit: number;
  link: number | null;
};
type Outcome = "ok" | "created" | "conflict" | "stopped" | "ended" | "missing" | "resumed" | "refused";

const STEPS = ["cloning", "auditing", "saving"] as const;
const stepAfter = (step: string | null) =>
  STEPS[Math.min(step === null ? 0 : STEPS.findIndex((known) => known === step) + 1, STEPS.length - 1)];
const STALL_MINUTES = 30;
const COST_PER_SAVE = 0.25;
const HOLD_USD = 3;

type Sim = Omit<Row, "job" | "credit" | "link"> & {
  beat: number;
  onRunner: boolean;
  held: boolean;
  refunded: boolean;
  jobCancelled: boolean;
  endedByWrite: boolean;
  spent: boolean;
  resumes: number | null;
  resumed: boolean;
};

const isLive = ({ status }: Pick<Sim, "status">) => status === "queued" || status === "running";

const hasStalled = (scan: Sim, now: number) => isLive(scan) && now - scan.beat > STALL_MINUTES;

type Simulation = { kept: Action[]; rows: Row[][]; outcomes: Outcome[]; active: number[][][] };

const jobOf = (scan: Sim): Row["job"] =>
  !scan.onRunner ? "none" : scan.jobCancelled ? "cancelled" : scan.endedByWrite ? null : "open";

const rowOf = (scan: Sim): Row => ({
  account: scan.account,
  status: scan.status,
  step: scan.step,
  findings: scan.findings,
  spend: scan.spend,
  job: jobOf(scan),
  credit: scan.held && !scan.refunded ? -HOLD_USD : 0,
  link: scan.resumes,
});

const resumeRefused = (source: Sim) =>
  !source.onRunner ||
  isLive(source) ||
  source.status === "succeeded" ||
  (source.status === "failed" && source.spent) ||
  source.resumed;

const simulate = (history: History): Simulation => {
  const sims: Sim[] = [];
  const kept: Action[] = [];
  const rows: Row[][] = [[]];
  const active: number[][][] = [[[], []]];
  const outcomes: Outcome[] = [];
  let now = 0;
  let saves = 0;
  const open = (by: Account, onRunner: boolean, resumes: number | null): Outcome => {
    const live = sims.find((scan) => scan.account === by && isLive(scan));
    if (live && !hasStalled(live, now)) return "conflict";
    if (live)
      Object.assign(live, {
        status: "failed",
        step: null,
        findings: 0,
        endedByWrite: false,
        jobCancelled: live.onRunner,
        refunded: live.held,
      });
    sims.push({
      account: by,
      status: "queued",
      step: null,
      findings: 0,
      spend: null,
      beat: now,
      onRunner,
      held: !onRunner,
      refunded: false,
      jobCancelled: false,
      endedByWrite: false,
      spent: false,
      resumes,
      resumed: false,
    });
    if (resumes !== null) sims[resumes].resumed = true;
    return resumes === null ? "created" : "resumed";
  };
  for (const action of history) {
    let outcome: Outcome = "ok";
    if (action.kind === "wait") now += action.minutes;
    else if (action.kind === "create" || action.kind === "createCloud")
      outcome = open(action.by, action.kind === "create", null);
    else {
      const index = action.scan % Math.max(sims.length, 1);
      const target = sims[index];
      if (!target) continue;
      const own = target.account === action.by;
      if (action.kind === "resume")
        outcome = !own ? "missing" : resumeRefused(target) ? "refused" : open(action.by, true, index);
      else {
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
          if (action.kind === "succeed") Object.assign(target, { status: "succeeded", step: null, endedByWrite: true });
          if (action.kind === "fail" || action.kind === "failSpent")
            Object.assign(target, {
              status: "failed",
              step: null,
              findings: 0,
              endedByWrite: true,
              spent: action.kind === "failSpent",
            });
          if (action.kind === "stop")
            Object.assign(target, { status: "stopped", step: null, findings: 0, jobCancelled: target.onRunner });
        }
        if (own && action.kind === "usage") target.spend = ++saves * COST_PER_SAVE;
      }
    }
    kept.push(action);
    rows.push(sims.map(rowOf));
    active.push(
      [0, 1].map((account) =>
        sims.flatMap((scan, at) => (scan.account === account && isLive(scan) && !hasStalled(scan, now) ? [at] : [])),
      ),
    );
    if (action.kind === "stop" || action.kind === "resume" || action.kind === "create" || action.kind === "createCloud")
      outcomes.push(outcome);
  }
  return { kept, rows, outcomes, active };
};

const actionArbitrary: fc.Arbitrary<Action> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constantFrom<Kind>("create", "create", "createCloud"),
      by: fc.constantFrom<Account>(0, 1),
      scan: fc.constant(0),
    }),
  },
  {
    weight: 7,
    arbitrary: fc.record({
      kind: fc.constantFrom<Kind>(
        "heartbeat",
        "advance",
        "succeed",
        "succeed",
        "fail",
        "failSpent",
        "stop",
        "stop",
        "stop",
        "usage",
        "resume",
        "resume",
      ),
      by: fc.constantFrom<Account>(0, 0, 0, 0, 0, 1),
      scan: fc.constantFrom(0, 0, 0, 0, 1, 1, 2, 3),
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
  {
    name: "a stalled Runner Scan is failed with no Findings and its job cancelled",
    history: [step("create"), step("advance"), step("advance"), wait(31), step("create"), step("heartbeat", 0)],
  },
  {
    name: "closing a stalled Scan leaves the Findings and jobs of another Account",
    history: [
      step("create"),
      step("advance"),
      step("create", 0, 1),
      step("advance", 1, 1),
      wait(29),
      step("advance", 1, 1),
      wait(1),
      wait(1),
      step("create"),
      step("heartbeat", 1, 1),
    ],
  },
  {
    name: "a new Scan closes only the stalled Scan of its own Account's Repo",
    history: [step("create"), step("create", 0, 1), wait(31), step("create"), step("create", 0, 1)],
  },
  {
    name: "a stop of an ended Scan leaves the live Scan of its Account",
    history: [step("create"), step("fail"), step("create"), step("stop"), step("stop", 1)],
  },
  {
    name: "a stop of a Runner Scan leaves the job and Findings of another Account",
    history: [
      step("create"),
      step("advance"),
      step("create", 0, 1),
      step("advance", 1, 1),
      step("stop"),
      step("stop", 0, 1),
    ],
  },
  {
    name: "a stalled cloud Scan gives its credit hold back once",
    history: [
      step("createCloud"),
      step("advance"),
      wait(31),
      step("createCloud"),
      wait(31),
      step("createCloud"),
      wait(31),
      step("create"),
    ],
  },
  {
    name: "a cloud Scan inside the window keeps its hold",
    history: [step("createCloud"), wait(30), step("createCloud"), wait(1), step("createCloud")],
  },
  {
    name: "a Scan ended before the window keeps its hold and job",
    history: [step("createCloud"), step("fail"), wait(31), step("create"), step("succeed"), wait(31), step("create")],
  },
  {
    name: "a stalled Scan does not count as active",
    history: [
      step("create"),
      step("create", 0, 1),
      wait(29),
      step("heartbeat", 1, 1),
      wait(1),
      step("heartbeat", 1, 1),
      wait(1),
      step("heartbeat", 1, 1),
    ],
  },
  {
    name: "a Stop closes the job of a live Runner Scan and no other",
    history: [step("create"), step("create", 0, 1), step("stop"), step("stop", 0, 1), step("stop", 1, 1)],
  },
  {
    name: "a failed Runner Scan resumes as a new Scan and the old one stays",
    history: [step("create"), step("advance"), step("fail"), step("resume"), step("usage"), step("advance", 1)],
  },
  {
    name: "a stopped Runner Scan resumes",
    history: [step("create"), step("stop"), step("resume")],
  },
  {
    name: "a Scan is not resumed twice",
    history: [step("create"), step("fail"), step("resume"), step("fail", 1), step("resume"), step("resume", 1)],
  },
  {
    name: "a succeeded or live Scan is not resumed",
    history: [step("create"), step("resume"), step("succeed"), step("resume")],
  },
  {
    name: "a Scan whose Pool was spent is not resumed",
    history: [step("create"), step("failSpent"), step("resume"), step("create"), step("stop", 1), step("resume", 1)],
  },
  {
    name: "a cloud Scan is not resumed",
    history: [step("createCloud"), step("fail"), step("resume")],
  },
  {
    name: "another Account cannot resume a Scan",
    history: [step("create"), step("fail"), step("resume", 0, 1), step("create", 0, 1), step("fail", 1, 1)],
  },
  {
    name: "a resume counts as a live Scan",
    history: [step("create"), step("fail"), step("create"), step("resume"), step("stop", 2), step("resume")],
  },
  {
    name: "a resume closes a stalled Scan of its Repo",
    history: [step("create"), step("stop"), step("createCloud"), wait(31), step("resume")],
  },
  {
    name: "a stalled Scan is not resumed",
    history: [step("create"), wait(31), step("resume")],
  },
  {
    name: "a Resumed Scan can be resumed in turn",
    history: [step("create"), step("fail"), step("resume"), step("stop", 1), step("resume", 1), step("fail", 2)],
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
  const jobs = await test.raw
    .select({ scanId: scanRunnerJobs.scanId, state: scanRunnerJobs.state })
    .from(scanRunnerJobs)
    .where(inArray(scanRunnerJobs.tenantId, accountIds));
  const credit = await test.raw
    .select({ scanId: tenantCreditLedger.scanId, amount: tenantCreditLedger.amountUsd })
    .from(tenantCreditLedger)
    .where(inArray(tenantCreditLedger.tenantId, accountIds));
  return ids.map(({ id, account }) => {
    const row = stored.find((scan) => scan.id === id);
    if (!row) throw new Error(`scan ${id} was not stored`);
    const job = jobs.find((found) => found.scanId === id);
    const ended = row.status === "succeeded" || row.status === "failed";
    return {
      account,
      // SAFETY: the ledger writes only the five states of Status.
      status: row.status as Status,
      step: row.step,
      findings: findings.filter((finding) => finding.scanId === id).length,
      spend: row.costUsd === null ? null : Number(row.costUsd),
      job: !job ? "none" : job.state === "cancelled" ? "cancelled" : ended ? null : "open",
      credit: credit.filter((entry) => entry.scanId === id).reduce((sum, entry) => sum + Number(entry.amount), 0),
      link: row.resumesScanId === null ? null : ids.findIndex((other) => other.id === row.resumesScanId),
    };
  });
};

oracleProperty<History, { rows: Row[][]; outcomes: Outcome[]; active: number[][][] }, Plan>({
  id: "scan-ledger-ended-and-live",
  law: {
    statement:
      "Once a Scan has succeeded, failed or stopped, its status, step and Findings never change; only spend may still be saved. A Stopped or failed Scan keeps no Findings. A Repo has at most one live Scan: a Scan whose last sign of life is more than 30 minutes old is stalled, no longer counts as active, no longer blocks the Repo, and the next new Scan closes it as failed, drops its Findings, gives its credit hold back once with no charge and cancels its Runner job. A Stop cancels the Runner job of the Scan it stops. A write or Stop by one Account never reaches a Scan of another. A Scan resumes only if it is the Account's own Runner Scan, ended as failed (Pool not spent) or stopped, and not resumed before; the resume is a new live Scan that points at it, and the old Scan does not change.",
    authority:
      "docs/adr/0021-ended-and-stalled-scans.md: The rule, A new Scan closes a Stalled Scan, A Runner's job; docs/adr/0016-resumed-scans.md: The rule; apps/elise-engine-api/GLOSSARY.md: Stopped Scan, Live Finding, Resumed Scan",
    limits:
      "One Repo per Account, one request at a time (races stay with #577). A Runner Scan holds no credit and a cloud Scan holds $3 (CLAUDE.md), so the hold is read on cloud Scans and the job on Runner Scans. A write or Stop that reaches a stalled Scan nobody closed is left out of the histories: ADR 0021 does not say what it does (question for the owner). A resumed Scan holds no credit and is given its job by the driver. Stop and failure do not touch credit here, and the Runner job of a Scan that ended through a write is not read. Resume is composed from resumeSource, resumeRefusalOf and create; the service's Runner, Plan and archive checks, and the link cleared when a launch fails, are not covered. Reads stored rows, not the Scan's answer from get.",
  },
  owns: [
    "src/modules/scan-ledger/queries/scan-ledger-queries.ts#neonScanRepo",
    "src/modules/scan-ledger/queries/scan-ledger-queries.ts#stopScanEffect",
  ],
  histories: {
    arbitrary: fc.array(actionArbitrary, { maxLength: 10 }),
    runs: 15,
    fixedSeeds: [1, 5, 7],
    fixed: FIXED,
  },
  resolve: (history) => ({ actions: simulate(history).kept }),
  model: ({ actions }) => {
    const { rows, outcomes, active } = simulate(actions);
    return { rows, outcomes, active };
  },
  driver: async ({ actions }, observe) => {
    const run = ++runs;
    const tenants = [await seedTenant(test, `ledger-${run}-a`), await seedTenant(test, `ledger-${run}-b`)];
    const accountIds = tenants.map(({ tenantId }) => tenantId);
    const partyIds = tenants.map(({ partyId }) => partyId);
    const repo = neonScanRepo(test.http);
    const url = "https://github.com/octocat/ledger";
    const repoIds = await Promise.all(
      accountIds.map(async (id) => (await Effect.runPromise(repo.ensureRepo(id, url))).id),
    );
    const made: { id: string; account: Account }[] = [];
    const outcomes: string[] = [];
    let saved = 0;
    let found = 0;
    const runnerIds = await Promise.all(
      accountIds.map(async (id, at) => {
        const [runner] = await test.raw
          .insert(tenantRunners)
          .values({ tenantId: id, name: `desk-${run}-${at}`, createdBy: partyIds[at] })
          .returning();
        return runner.id;
      }),
    );
    const queue = async (by: Account, onRunner: boolean, resumes: string | undefined): Promise<Outcome> => {
      const id = `o${run}-${made.length}`;
      const params = {
        scanId: id,
        accountId: accountIds[by],
        repo: url,
        options: {
          skill: "full" as const,
          model: "claude-haiku-5-5" as const,
          effort: "high" as const,
          profile: "standard" as const,
          maxBudgetUsd: 1,
        },
        createdAt: new Date().toISOString(),
        ...(resumes !== undefined && { resumesScanId: resumes }),
      };
      const outcome = await orFailure(repo.create(params, repoIds[by], Date.now()), () => "created");
      if (outcome !== "created") return outcome === "Conflict" ? "conflict" : "refused";
      await test.raw.update(scans).set({ updatedAt: new Date() }).where(eq(scans.id, id));
      if (onRunner)
        await test.raw.insert(scanRunnerJobs).values({
          tenantId: accountIds[by],
          scanId: id,
          runnerId: runnerIds[by],
          state: "queued",
          repoUrl: url,
          prompt: "p",
          optionsJson: "{}",
          priorsJson: "[]",
          resumesScanId: resumes ?? null,
        });
      else
        await test.raw
          .insert(tenantCreditLedger)
          .values({ tenantId: accountIds[by], kind: "scan_hold", amountUsd: `-${HOLD_USD}.0000`, scanId: id });
      made.push({ id, account: by });
      return resumes === undefined ? "created" : "resumed";
    };
    const clock = useOracleClock();
    try {
      observe("rows", []);
      observe("active", [[], []]);
      for (const action of actions) {
        if (action.kind === "wait") vi.advanceTimersByTime(action.minutes * 60_000);
        else if (action.kind === "create" || action.kind === "createCloud")
          outcomes.push(await queue(action.by, action.kind === "create", undefined));
        else if (action.kind === "resume" && made.length > 0) {
          const source = made[action.scan % made.length];
          const resumable = await Effect.runPromise(repo.resumeSource(accountIds[action.by], source.id));
          outcomes.push(
            resumable === null
              ? "missing"
              : resumeRefusalOf(resumable) !== null
                ? "refused"
                : await queue(action.by, true, source.id),
          );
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
          if (action.kind === "fail" || action.kind === "failSpent")
            await Effect.runPromise(
              repo.mark(acting, target.id, {
                status: "failed",
                error: action.kind === "fail" ? "boom" : "the scan's budget is spent",
              }),
            );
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
        observe(
          "active",
          await Promise.all(
            accountIds.map(async (id) => {
              const live = await Effect.runPromise(repo.activeSince(id, Date.now()));
              return made.flatMap(({ id: scanId }, at) => (live.some((scan) => scan.scanId === scanId) ? [at] : []));
            }),
          ),
        );
      }
      observe("outcomes", outcomes);
    } catch (error) {
      observe("crash", error instanceof Error ? error.message.slice(0, 200) : String(error));
    } finally {
      clock.release();
    }
  },
  check: ({ actions }, seen, expected) => {
    // SAFETY: the driver observes "rows" only as the Row[] that readRows returns.
    const states = seen.filter(({ checkpoint }) => checkpoint === "rows").map(({ value }) => value as Row[]);
    const outcomes = seen.find(({ checkpoint }) => checkpoint === "outcomes")?.value;
    const active = seen.filter(({ checkpoint }) => checkpoint === "active").map(({ value }) => value);
    const crash = seen.find(({ checkpoint }) => checkpoint === "crash");
    return (
      (crash && violation("crash", String(crash.value), "a legal history never makes the Scan ledger throw")) ??
      differs("outcomes", "create, resume and stop answer as the rules say", outcomes, expected.outcomes) ??
      differs("active", "a Scan counts as active up to the end of the stall window", active, expected.active) ??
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
      corrupt: (trace) =>
        withRowsFrom(trace, stateCount(trace) - 1, (row) => ({ ...row, status: "failed", findings: 0 })),
    },
    {
      name: "a second live Scan in a Repo is rejected",
      law: "a Repo has at most one live Scan",
      history: { fixed: "a second Scan is refused while the first lives" },
      corrupt: (trace) =>
        mapStates(trace, (rows, at) =>
          at === stateCount(trace) - 1
            ? [
                ...rows,
                {
                  account: 0,
                  status: "queued",
                  step: null,
                  findings: 0,
                  spend: null,
                  job: "open",
                  credit: 0,
                  link: null,
                },
              ]
            : rows,
        ),
    },
    {
      name: "a Scan changed by another Account is rejected",
      law: "an action never reaches another Account",
      history: { fixed: "another Account changes nothing" },
      corrupt: (trace) => withRowsFrom(trace, 4, (row) => (row.account === 0 ? { ...row, step: "saving" } : row)),
    },
    {
      name: "a stalled Scan whose credit hold was never given back is rejected",
      law: "the stored rows follow ADR 0021",
      history: { fixed: "a stalled cloud Scan gives its credit hold back once" },
      corrupt: (trace) => withRowsFrom(trace, 2, (row) => (row.status === "failed" ? { ...row, credit: -3 } : row)),
    },
    {
      name: "a stalled Scan whose Runner job stays open is rejected",
      law: "the stored rows follow ADR 0021",
      history: { fixed: "a stalled Runner Scan is failed with no Findings and its job cancelled" },
      corrupt: (trace) => withRowsFrom(trace, 3, (row) => (row.status === "failed" ? { ...row, job: "open" } : row)),
    },
    {
      name: "a second resume of one Scan that is accepted is rejected",
      law: "create, resume and stop answer as the rules say",
      history: { fixed: "a Scan is not resumed twice" },
      corrupt: (trace) =>
        trace.map((seen) =>
          seen.checkpoint === "outcomes" && Array.isArray(seen.value)
            ? { ...seen, value: seen.value.map((outcome) => (outcome === "refused" ? "resumed" : outcome)) }
            : seen,
        ),
    },
    {
      name: "a stalled Scan that still counts as active is rejected",
      law: "a Scan counts as active up to the end of the stall window",
      history: { fixed: "a stalled Scan does not count as active" },
      corrupt: (trace) =>
        trace.map((seen) =>
          seen.checkpoint === "active" && Array.isArray(seen.value) ? { ...seen, value: [[0], [1]] } : seen,
        ),
    },
    {
      name: "a stopped Scan that keeps a Finding is rejected",
      law: "the stored rows follow ADR 0021",
      history: { fixed: "a stopped Scan keeps no Findings" },
      corrupt: (trace) => withRowsFrom(trace, 3, (row) => (row.status === "stopped" ? { ...row, findings: 1 } : row)),
    },
  ],
});

const stateCount = (trace: ReadonlyArray<Observation>) =>
  trace.filter(({ checkpoint }) => checkpoint === "rows").length;

const mapStates = (trace: ReadonlyArray<Observation>, change: (rows: Row[], at: number) => Row[]) => {
  let at = -1;
  return trace.map((seen) => {
    if (seen.checkpoint !== "rows" || !Array.isArray(seen.value)) return seen;
    at += 1;
    // SAFETY: the driver observes "rows" only as the Row[] that readRows returns.
    return { ...seen, value: change(seen.value as Row[], at) };
  });
};

const withRowsFrom = (trace: ReadonlyArray<Observation>, from: number, change: (row: Row) => Row) =>
  mapStates(trace, (rows, at) => (at >= from ? rows.map(change) : rows));

const isLiveRow = ({ status }: Row) => status === "queued" || status === "running";

const oneLivePerRepo = (states: Row[][]) => {
  for (const rows of states)
    for (const account of [0, 1])
      if (rows.filter((row) => row.account === account && isLiveRow(row)).length > 1)
        return violation("rows", "a Repo has two live Scans", "a Repo has at most one live Scan");
};

const endedStayEnded = (states: Row[][]) => {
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
};

const otherAccountsUntouched = (actions: Action[], states: Row[][]) => {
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
};
