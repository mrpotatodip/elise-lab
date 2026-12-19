import { differs, oracleProperty, pass, type Observation } from "@tanstack/oracles";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import * as fc from "fast-check";
import {
  platformMasterPlans,
  scanFindings,
  scanRepoBranches,
  scanRepos,
  scans,
  tenantRunners,
  tenantSubscriptions,
} from "@repo/db-elise/schema";
import { afterAll, beforeAll, vi } from "vitest";
import { z } from "zod";
import { fakeBindings, TEST_DATA_MASTER_KEY, TEST_TOKEN, testExecutionContext } from "#/__tests__/fake-bindings";
import { claimJobSvc, runnerSandbox } from "#/__tests__/keyed-test-deps";
import { branchIdOf, openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { recordScanTxSvc } from "#/modules/scan-records";
import { scanKey } from "#/modules/scan-store";
import type { ScanParams } from "#/schemas";

type Severity = "critical" | "high" | "medium" | "low";
type File = "src/a.ts" | "src/deep/a.ts" | "src-old/a.ts" | "web/a.ts" | "src" | null;
type Answer = "still_there" | "gone" | "not_reached" | "silent";
type Problem = { severity: Severity; file: File; answer: Answer; reported: boolean; later: boolean };
type Extra = "none" | "unknown" | "known" | "later";
type History = { problems: Problem[]; filler: 0 | 49 | 50; folder: boolean; extra: Extra };
type Listed = Problem & { title: string };
type Observe = Parameters<Parameters<typeof oracleProperty<History, null>>[0]["driver"]>[1];

const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];
const LIMIT = 50;
const FOLDER = "src";
const EXTRA = "extra";
const REPO = "https://github.com/octocat/fix-check";

const problemsOf = ({ problems, filler }: History): Listed[] => {
  const seeded = [
    ...problems,
    ...Array.from({ length: filler }, (): Problem => ({
      severity: "medium",
      file: "src/a.ts",
      answer: "gone",
      reported: false,
      later: false,
    })),
  ];
  return seeded.map((problem, at) => ({ ...problem, later: at > 0 && problem.later, title: `p${at}` }));
};

const insideFolders = (file: File, folder: boolean) =>
  !folder || file === FOLDER || (file !== null && file.startsWith(`${FOLDER}/`));

const answerOwed = (problem: Listed, given: ReadonlySet<string>) => {
  if (problem.reported) return "foundAgain";
  if (!given.has(problem.title)) return "notRechecked";
  if (problem.answer === "still_there") return "foundAgain";
  return problem.answer === "gone" ? "notFound" : "notRechecked";
};

const BRANCH_LINE = 3;
const REPORTED_LINE = 7;

const EntrySchema = z.object({
  title: z.string(),
  fingerprint: z.string(),
  status: z.string(),
  severity: z.string().nullable(),
  class: z.string(),
  file: z.string().nullable(),
  line: z.number().nullable(),
});
const EntriesSchema = z
  .array(EntrySchema)
  .transform((entries) => entries.toSorted((a, b) => a.title.localeCompare(b.title)));
const DiffSchema = z.object({
  scanId: z.string(),
  previousScanId: z.string().nullable(),
  new: EntriesSchema,
  stillOpen: EntriesSchema,
  notRechecked: EntriesSchema,
  fixed: EntriesSchema,
  regressed: EntriesSchema,
  fixCheck: z.object({
    firstScanId: z.string(),
    foundAgain: EntriesSchema,
    notFound: EntriesSchema,
    notRechecked: EntriesSchema,
  }),
});

const entry = (title: string, severity: Severity, file: File, line: number) => ({
  title,
  fingerprint: fingerprintOf(title),
  status: "confirmed",
  severity,
  class: "authz",
  file,
  line,
});

const reportedEntry = (title: string, severity: Severity, file: File) => ({
  ...entry(title, severity, file ?? "src/a.ts", REPORTED_LINE),
  class: "full-audit",
});

const sortedByTitle = (entries: ReturnType<typeof entry>[]) =>
  entries.toSorted((a, b) => a.title.localeCompare(b.title));
const BranchSchema = z.object({
  findings: z.array(z.object({ title: z.string(), state: z.string(), triage: z.unknown() })),
});
const EnvelopeSchema = z.object({ data: z.unknown() });

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.find((one) => one.checkpoint === checkpoint)?.value;

const givenIn = (trace: ReadonlyArray<Observation>) => z.array(z.string()).parse(valueAt(trace, "given"));

let test: TestDb;
let runs = 0;
const app = tenantRouteApp(() => test, { connectedRunnerSources: () => Effect.succeed(["git", "verify_fix"]) });
const { env, store } = fakeBindings();

beforeAll(async () => {
  test = await openTestDb();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterAll(async () => {
  vi.restoreAllMocks();
  await test.close();
});

const dataOf = async (tenantId: string, path: string, json?: Record<string, string>) => {
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method: json === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}`, "x-account-id": tenantId, "content-type": "application/json" },
      body: json === undefined ? undefined : JSON.stringify(json),
    }),
    env,
    testExecutionContext,
  );
  return EnvelopeSchema.parse(await res.json()).data;
};

const seedAccount = async () => {
  const run = ++runs;
  const { tenantId, partyId } = await seedTenant(test, `fix-check-${run}`);
  const [pro] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "pro"));
  await test.raw.insert(tenantSubscriptions).values({ tenantId, planId: pro.id, status: "active", source: "grant" });
  const repoId = await seedRepo(test, tenantId, REPO);
  const [runner] = await test.raw
    .insert(tenantRunners)
    .values({
      tenantId,
      name: "laptop",
      createdBy: partyId,
      tokenHash: `fix-check-oracle-${run}`,
      pairedAt: new Date(),
    })
    .returning();
  return { run, tenantId, repoId, runnerId: runner.id };
};

type Account = Awaited<ReturnType<typeof seedAccount>>;

const fingerprintOf = (title: string) => title.padStart(64, "0");

type Found = Pick<Listed, "title" | "severity" | "file"> & { fingerprint?: string };

const branchScan = async (
  { run, tenantId, repoId }: Account,
  name: string,
  createdAt: Date,
  found: Found[],
  over: Partial<typeof scans.$inferInsert> = {},
) => {
  const id = `${name}-${run}`;
  await test.raw.insert(scans).values(
    scanValues(tenantId, repoId, id, createdAt.toISOString(), {
      skill: "full",
      partial: false,
      profileMet: "quick",
      branch: "main",
      branchId: await branchIdOf(test, repoId),
      ...over,
    }),
  );
  if (found.length > 0)
    await test.raw.insert(scanFindings).values(
      found.map(({ title, severity, file, fingerprint = fingerprintOf(title) }) => ({
        tenantId,
        scanId: id,
        findingId: fingerprint,
        fingerprint,
        status: "confirmed" as const,
        severity,
        title,
        class: "authz",
        file,
        line: BRANCH_LINE,
        origin: "new" as const,
      })),
    );
  return id;
};

const scansThatDoNotCount = async (account: Account, problems: Listed[]) => {
  await test.raw.insert(scanRepoBranches).values({
    tenantId: account.tenantId,
    repoId: account.repoId,
    name: "develop",
  });
  const noise = [...problems.map(({ title }) => title), EXTRA].map((title): Found => ({
    title: `noise ${title}`,
    fingerprint: fingerprintOf(title),
    severity: "critical",
    file: "src/a.ts",
  }));
  const at = new Date(Date.UTC(2026, 10, 2));
  await branchScan(account, "failed", at, noise, { status: "failed", partial: null, profileMet: null });
  await branchScan(account, "lite", at, noise, { skill: "lite", partial: null, profileMet: null });
  await branchScan(account, "other", at, noise, {
    branch: "develop",
    branchId: await branchIdOf(test, account.repoId, "develop"),
  });
};

const recordOf = (title: string, severity: Severity, file: File) => ({
  verdict: "confirmed",
  fingerprint: fingerprintOf(title),
  title,
  class: "authz",
  description: "reads another tenant's data",
  severity: { overall_severity: severity },
  evidence: [{ file: file ?? "src/a.ts", line: REPORTED_LINE, description: "no tenant filter" }],
  remediation: { strategy: "add the filter" },
});

const branchState = async ({ tenantId, repoId }: Account) => {
  const { findings } = BranchSchema.parse(await dataOf(tenantId, `/repos/${repoId}/findings?branch=main&limit=100`));
  const branches = await test.raw
    .select({ name: scanRepoBranches.name })
    .from(scanRepoBranches)
    .where(eq(scanRepoBranches.repoId, repoId));
  const [repo] = await test.raw
    .select({ defaultBranch: scanRepos.defaultBranch })
    .from(scanRepos)
    .where(eq(scanRepos.id, repoId));
  return {
    findings: findings.toSorted((a, b) => a.title.localeCompare(b.title)),
    branches: branches.map(({ name }) => name).toSorted(),
    defaultBranch: repo.defaultBranch,
  };
};

const runFixCheck = async (history: History, observe: Observe) => {
  const account = await seedAccount();
  const { tenantId, runnerId } = account;
  const problems = problemsOf(history);
  const first = await branchScan(
    account,
    "first",
    new Date(Date.UTC(2026, 10, 1)),
    problems.filter((problem) => !problem.later),
  );
  await scansThatDoNotCount(account, problems);
  const { scanId } = z.object({ scanId: z.string() }).parse(
    await dataOf(tenantId, "/scans", {
      repo: REPO,
      ref: "elise-fix/one",
      runner_id: runnerId,
      fix_check_of: first,
    }),
  );
  await branchScan(
    account,
    "later",
    new Date(Date.now() + 60_000),
    problems.filter((problem) => problem.later),
  );
  const before = await branchState(account);

  const [queued] = await test.raw.select().from(scans).where(eq(scans.id, scanId));
  const params: ScanParams = {
    scanId,
    accountId: tenantId,
    repo: REPO,
    ref: queued.ref ?? undefined,
    options: {
      skill: "full",
      model: "claude-sonnet-5-5",
      effort: "high",
      profile: "quick",
      maxBudgetUsd: 2,
      scopePaths: history.folder ? [FOLDER] : undefined,
    },
    keySource: "account",
    runnerId,
    createdAt: queued.createdAt.toISOString(),
  };
  await runnerSandbox(test.http, params, runnerId).launchAgent(params.options);
  const job = await Effect.runPromise(claimJobSvc(test.http, runnerId, ["git", "verify_fix"]));
  const handover = job?.handoverFiles?.find(({ name }) => name === "open-problems.json");
  const { problems: handed } = z
    .object({ problems: z.array(z.object({ title: z.string() })) })
    .parse(JSON.parse(handover?.content ?? '{"problems":[]}'));
  observe("given", handed.map(({ title }) => title).toSorted());

  const write = (name: string, content: string) => store.set(scanKey(tenantId, scanId, name), content);
  write("REPORT.md", "# Report");
  write(
    "findings.json",
    JSON.stringify([
      ...problems.filter(({ reported }) => reported).map((p) => recordOf(p.title, p.severity, p.file)),
      ...(history.extra !== "none" ? [recordOf(EXTRA, "high", "src/a.ts")] : []),
    ]),
  );
  write(
    "open-problem-checks.json",
    JSON.stringify({
      checks: problems
        .filter(({ answer }) => answer !== "silent")
        .map(({ title, answer }) => ({ fingerprint: fingerprintOf(title), answer })),
    }),
  );
  await test.raw.update(scans).set({ branch: params.ref, verifyOnly: false }).where(eq(scans.id, scanId));
  await Effect.runPromise(
    recordScanTxSvc(
      test.pool,
      { REPORTS: env.REPORTS, DATA_MASTER_KEY: TEST_DATA_MASTER_KEY },
      params,
      "succeeded",
      null,
      null,
    ),
  );

  const [ended] = await test.raw
    .select({ status: scans.status, branchId: scans.branchId })
    .from(scans)
    .where(eq(scans.id, scanId));
  observe("before", before);
  observe("after", await branchState(account));
  observe("scan", ended);

  if (history.extra === "known" || history.extra === "later")
    await branchScan(
      account,
      "ends-after",
      history.extra === "known" ? new Date(Date.UTC(2026, 10, 3)) : new Date(Date.now() + 120_000),
      [{ title: EXTRA, severity: "high", file: "src/a.ts" }],
    );
  const diff = DiffSchema.parse(await dataOf(tenantId, `/scans/${scanId}/diff`));
  observe("answers", {
    ...diff,
    scanId: diff.scanId === scanId,
    previousScanId: diff.previousScanId === first,
    fixCheck: { ...diff.fixCheck, firstScanId: diff.fixCheck.firstScanId === first },
  });
};

const drive = (history: History, observe: Observe) =>
  runFixCheck(history, observe).catch((cause: Error) => observe("failure", String(cause)));

const failureIn = (trace: ReadonlyArray<Observation>, law: string) =>
  differs("failure", law, valueAt(trace, "failure"), undefined, "production threw");

const problemArbitrary: fc.Arbitrary<Problem> = fc.record({
  severity: fc.constantFrom<Severity>(...SEVERITIES),
  file: fc.constantFrom<File>("src/a.ts", "src/deep/a.ts", "src-old/a.ts", "web/a.ts", "src", null),
  answer: fc.constantFrom<Answer>("still_there", "gone", "gone", "not_reached", "silent"),
  reported: fc.boolean(),
  later: fc.boolean(),
});

const historyArbitrary: fc.Arbitrary<History> = fc.record({
  problems: fc.array(problemArbitrary, { minLength: 1, maxLength: 5 }),
  filler: fc.oneof(
    { weight: 8, arbitrary: fc.constant(0 as const) },
    { weight: 1, arbitrary: fc.constantFrom(49 as const, 50 as const) },
  ),
  folder: fc.boolean(),
  extra: fc.constantFrom<Extra>("none", "unknown", "known", "later"),
});

const one = (over: Partial<Problem> = {}): Problem => ({
  severity: "high",
  file: "src/a.ts",
  answer: "gone",
  reported: false,
  later: false,
  ...over,
});

const FIXED: { name: string; history: History }[] = [
  {
    name: "every answer and a report of the same problem",
    history: {
      problems: [
        one({ answer: "still_there" }),
        one(),
        one({ answer: "not_reached" }),
        one({ answer: "silent" }),
        one({ reported: true }),
      ],
      filler: 0,
      folder: false,
      extra: "unknown",
    },
  },
  {
    name: "a problem past the limit is answered gone",
    history: { problems: [one({ severity: "low" })], filler: 50, folder: false, extra: "none" },
  },
  {
    name: "the worst problem is handed over ahead of the limit",
    history: {
      problems: [one({ severity: "low" }), one({ severity: "critical" })],
      filler: 49,
      folder: false,
      extra: "none",
    },
  },
  {
    name: "problems outside the folder are answered gone",
    history: {
      problems: [one(), one({ file: "src-old/a.ts" }), one({ file: null }), one({ file: "src" })],
      filler: 0,
      folder: true,
      extra: "none",
    },
  },
  {
    name: "a problem outside the folder does not use a place under the limit",
    history: {
      problems: [one({ severity: "critical", file: "web/a.ts" }), one({ severity: "low" })],
      filler: 49,
      folder: true,
      extra: "none",
    },
  },
  {
    name: "a Branch Scan queued after the fix check finds more before the claim",
    history: {
      problems: [one(), one({ later: true, reported: true }), one({ later: true })],
      filler: 0,
      folder: false,
      extra: "none",
    },
  },
  {
    name: "its own finding was found by an earlier Branch Scan that ended after the claim",
    history: { problems: [one({ reported: true })], filler: 0, folder: false, extra: "known" },
  },
  {
    name: "its own finding was found only by a later Branch Scan",
    history: { problems: [one()], filler: 0, folder: false, extra: "later" },
  },
];

const OUTSIDE = "a problem outside the folder";
const PAST = "more problems than the limit";
const LATER = "a problem found after the fix check was queued";

const reached = (history: History) => {
  const problems = problemsOf(history);
  const eligible = problems.filter((problem) => insideFolders(problem.file, history.folder));
  return [
    ...(eligible.length < problems.length ? [OUTSIDE] : []),
    ...(eligible.length > LIMIT ? [PAST] : []),
    ...(problems.some((problem) => problem.later) ? [LATER] : []),
  ];
};

const histories = {
  arbitrary: historyArbitrary,
  runs: 8,
  fixedSeeds: [1],
  fixed: FIXED,
  states: [OUTSIDE, PAST, LATER],
  bases: 1,
  constructed: [
    {
      name: "one more problem outside the chosen folder",
      enters: [OUTSIDE],
      build: (base: History): History => ({
        ...base,
        folder: true,
        problems: [one({ file: "web/a.ts" }), ...base.problems.slice(0, 4)],
      }),
    },
    {
      name: "a full limit of other problems beside these",
      enters: [PAST],
      build: (base: History): History => ({ ...base, folder: false, filler: 50 }),
    },
    {
      name: "one more problem from a later Branch Scan",
      enters: [LATER],
      build: (base: History): History => ({
        ...base,
        problems: [...base.problems.slice(0, 1), one({ later: true }), ...base.problems.slice(1, 4)],
      }),
    },
  ],
};

const AUTHORITY =
  "docs/adr/0004-repo-branches.md: Fix check; issue #781 acceptance criteria; apps/elise-engine-api/GLOSSARY.md: Fix check";
const LIMITS =
  "One Repo, one tracked Branch with findings, confirmed problems with no decision on them, plain (unsealed) Branch rows, at most 55 problems, one folder. The order inside a list and inside the handover is not read, and which of equally severe problems the limit of 50 keeps is left open. Decided problems and resumed fix checks are not covered.";

const handedOverLaw = "fix check handover";

oracleProperty<History, Listed[]>({
  id: "fix-check-handover",
  law: {
    statement:
      "A fix check is handed the open problems of the first Scan's Branch as they are when the Runner takes the job, limited to the chosen folders, at most 50 of them, and none left out is more severe than one handed over.",
    authority: AUTHORITY,
    limits: LIMITS,
  },
  owns: ["src/modules/decided-problems/handlers/handover-svc.ts#scanHandoverFilesSvc"],
  histories,
  reached,
  model: (history) => problemsOf(history).filter((problem) => insideFolders(problem.file, history.folder)),
  driver: drive,
  check: (_history, trace, eligible) => {
    const failed = failureIn(trace, handedOverLaw);
    if (failed) return failed;
    const given = new Set(givenIn(trace));
    const handed = eligible.filter(({ title }) => given.has(title));
    const rank = (problem: Listed) => SEVERITIES.indexOf(problem.severity);
    const leastHanded = Math.max(-1, ...handed.map(rank));
    return (
      differs("given", handedOverLaw, given.size, handed.length, "a problem outside the folder was handed over") ??
      differs("given", handedOverLaw, given.size, Math.min(LIMIT, eligible.length), "the number handed over") ??
      differs(
        "given",
        handedOverLaw,
        eligible
          .filter((problem) => !given.has(problem.title) && rank(problem) < leastHanded)
          .map(({ title }) => title),
        [],
        "a more severe problem was left out",
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: "a problem outside the folder is handed over",
      law: handedOverLaw,
      history: { fixed: "problems outside the folder are answered gone" },
      corrupt: (trace) =>
        trace.map((seen) => (seen.checkpoint === "given" ? { ...seen, value: ["p0", "p1", "p3"] } : seen)),
    },
  ],
});

const answerLaw = "fix check answers";

oracleProperty<History, Listed[]>({
  id: "fix-check-answers",
  law: {
    statement:
      "Every open problem of the first Scan's Branch gets exactly one answer against the first Scan: found again when this Scan reported it, or was given it and answered still_there; not found only when it was given it and answered gone; not re-checked otherwise. Such a problem is never new. Of the Scan's own findings, still open holds the listed problems and those an earlier Scan of the Branch saw, and new the rest; nothing is fixed or regressed; the top level repeats not re-checked; and every entry carries the finding's severity, class, file and line.",
    authority: `${AUTHORITY}; docs/adr/0004-repo-branches.md: A scan diff compares with the previous Scan of the same Branch`,
    limits: `${LIMITS} Which problems were given is read from the handover, which fix-check-handover judges.`,
  },
  owns: ["src/modules/repos/queries/diff-rows-queries.ts#fixCheckDiffEffect"],
  histories,
  reached,
  model: problemsOf,
  driver: drive,
  check: (history, trace, problems) => {
    const failed = failureIn(trace, answerLaw);
    if (failed) return failed;
    const given = new Set(givenIn(trace));
    const owed = ({ title, severity, file, reported }: Listed) =>
      reported ? reportedEntry(title, severity, file) : entry(title, severity, file, BRANCH_LINE);
    const listed = (answer: ReturnType<typeof answerOwed>) =>
      sortedByTitle(problems.filter((problem) => answerOwed(problem, given) === answer).map(owed));
    const extra = reportedEntry(EXTRA, "high", "src/a.ts");
    return (
      differs("answers", answerLaw, valueAt(trace, "answers"), {
        scanId: true,
        previousScanId: true,
        new: history.extra === "unknown" || history.extra === "later" ? [extra] : [],
        stillOpen: sortedByTitle([
          ...problems.filter((problem) => problem.reported).map(owed),
          ...(history.extra === "known" ? [extra] : []),
        ]),
        notRechecked: listed("notRechecked"),
        fixed: [],
        regressed: [],
        fixCheck: {
          firstScanId: true,
          foundAgain: listed("foundAgain"),
          notFound: listed("notFound"),
          notRechecked: listed("notRechecked"),
        },
      }) ?? pass
    );
  },
  calibrations: [
    {
      name: "a problem that was not given is answered not found",
      law: answerLaw,
      history: { fixed: "a problem past the limit is answered gone" },
      corrupt: (trace) => trace.map((seen) => (seen.checkpoint === "given" ? { ...seen, value: [] } : seen)),
    },
  ],
});

const nothingLaw = "fix check decides nothing";

oracleProperty<History, null>({
  id: "fix-check-decides-nothing",
  law: {
    statement:
      "A succeeded fix check is on no Branch, and the first Branch's findings, their states and decisions, the Repo's Branches and its default Branch are the same after it ends as before the Runner took the job.",
    authority: AUTHORITY,
    limits: `${LIMITS} The Verdict, which does count the fix check, is not read.`,
  },
  owns: ["src/modules/scan-records/handlers/neon-scan-results.ts#neonScanResults"],
  histories,
  reached,
  model: () => null,
  driver: drive,
  check: (_history, trace) =>
    failureIn(trace, nothingLaw) ??
    differs("after", nothingLaw, valueAt(trace, "after"), valueAt(trace, "before")) ??
    differs("scan", nothingLaw, valueAt(trace, "scan"), { status: "succeeded", branchId: null }) ??
    pass,
  calibrations: [
    {
      name: "the fix check closes a problem",
      law: nothingLaw,
      history: { fixed: "every answer and a report of the same problem" },
      corrupt: (trace) =>
        trace.map((seen) =>
          seen.checkpoint === "after" ? { ...seen, value: { findings: [], branches: [], defaultBranch: null } } : seen,
        ),
    },
  ],
});
