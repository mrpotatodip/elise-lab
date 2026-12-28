import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import { Effect } from "effect";
import { afterAll, beforeAll } from "vitest";
import { z } from "zod";
import { sha256Hex } from "@repo/db-elise";
import { scanFindings, scanFindingTriage, scanRepoBranches, scans } from "@repo/db-elise/schema";
import { sealFindingRowsSvc } from "#/modules/scan-records/handlers";
import type { ReportedFindingRow } from "#/modules/scan-records/types";
import type { Sealer } from "#/modules/sealed-data";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { testSealer } from "#/__tests__/sealed-test-helpers";

const WORST_FIRST = ["critical", "high", "medium", "low", "informational"] as const;
const DISMISSALS = ["false_positive", "accepted_risk", "duplicate"] as const;
const DECISIONS = ["none", "fixed", ...DISMISSALS] as const;
const FILES = ["a.ts", "b.ts", "c.ts"] as const;
const FOREIGN_ACCOUNT = "00000000-0000-4000-8000-00000000f00d";

type Severity = (typeof WORST_FIRST)[number];
type Decision = (typeof DECISIONS)[number];
type File = (typeof FILES)[number];
type Held = {
  variant: 0 | 1 | 2;
  kind: "sealed" | "plain" | "foreign";
  files: File[];
  legacy: boolean;
  storedHmac: boolean;
  scan: "main" | "other" | "failed" | "later";
};
type Report = { by: "fingerprint" | "id"; files: File[]; severity: Severity | null };
type Problem = {
  form: "old" | "sealed";
  held: Held[];
  decision: Decision;
  abroad: boolean;
  reports: Report[];
};
type History = { problems: Problem[] };
type Saved = {
  fingerprint: string;
  id: string;
  hmac: string | null;
  status: string;
  severity: string | null;
  origin: string;
};

const savedList = z.array(
  z.object({
    fingerprint: z.string(),
    id: z.string(),
    hmac: z.string().nullable(),
    status: z.string(),
    severity: z.string().nullable(),
    origin: z.string(),
  }),
);

const isDismissal = (decision: Decision) => decision !== "none" && decision !== "fixed";
const idOf = (index: number, variant = 0) => `p${index}${["", "b", "c"][variant]}`;

const baseIds = [0, 1, 2].flatMap((index) => [0, 1, 2].map((variant) => idOf(index, variant)));
const hashed = new Map<string, string>();
const keyed = new Map<string, string>();
let sealer: Sealer;
let foreignSealer: Sealer;

const learn = async (texts: readonly string[]) => {
  for (const text of texts) {
    hashed.set(text, await sha256Hex(text));
    keyed.set(text, await sealer.fingerprint(text));
  }
};

const sha = (text: string) => hashed.get(text) ?? "";
const hmac = (text: string) => keyed.get(text) ?? "";

const normalized = (problem: Problem): Problem => {
  const held = [
    ...problem.held.filter(({ scan }) => scan !== "later"),
    ...problem.held.filter(({ scan }) => scan === "later"),
  ];
  const decision = held.length === 0 ? "none" : problem.decision;
  const reachable = held.length > 0 || problem.abroad;
  return {
    form: problem.form,
    decision,
    abroad: problem.abroad,
    held: held.map((record) => ({
      ...record,
      storedHmac: problem.form === "sealed" ? true : record.storedHmac,
    })),
    reports: problem.reports.map((report) => ({
      ...report,
      by: reachable ? report.by : "id",
    })),
  };
};

const arbitrary: fc.Arbitrary<History> = fc.record({
  problems: fc.array(
    fc.record({
      form: fc.constantFrom<Problem["form"]>("old", "sealed"),
      held: fc.array(
        fc.record({
          variant: fc.constantFrom<Held["variant"]>(0, 1, 2),
          kind: fc.constantFrom<Held["kind"]>("sealed", "sealed", "plain", "foreign"),
          files: fc.uniqueArray(fc.constantFrom<File>(...FILES), { maxLength: 2 }),
          legacy: fc.boolean(),
          storedHmac: fc.boolean(),
          scan: fc.constantFrom<Held["scan"]>("main", "other", "failed", "later"),
        }),
        { maxLength: 3 },
      ),
      decision: fc.constantFrom(...DECISIONS),
      abroad: fc.boolean(),
      reports: fc.array(
        fc.record({
          by: fc.constantFrom<Report["by"]>("fingerprint", "id"),
          files: fc.uniqueArray(fc.constantFrom<File>(...FILES), { maxLength: 2 }),
          severity: fc.constantFrom<Severity | null>(...WORST_FIRST, null),
        }),
        { minLength: 1, maxLength: 3 },
      ),
    }),
    { minLength: 1, maxLength: 3 },
  ),
});

const heldRecord = (over: Partial<Held> = {}): Held => ({
  variant: 0,
  kind: "sealed",
  files: ["a.ts"],
  legacy: false,
  storedHmac: false,
  scan: "main",
  ...over,
});

const report = (over: Partial<Report> = {}): Report => ({
  by: "fingerprint",
  files: ["a.ts"],
  severity: "high",
  ...over,
});

const heldFilesOf = ({ files, legacy }: Held) => (legacy ? files.slice(0, 1) : files);

const keepsDecision = (found: Problem, one: Report) => {
  const heldFiles = found.held.flatMap(heldFilesOf);
  return (heldFiles.length === 0 && one.files.length === 0) || one.files.some((file) => heldFiles.includes(file));
};

const problem = (over: Partial<Problem> = {}): Problem =>
  normalized({ form: "old", held: [heldRecord()], decision: "none", abroad: false, reports: [report()], ...over });

const only = (...problems: Problem[]): History => ({ problems });

const heldFingerprintOf = ({ form }: Problem, index: number) => (form === "old" ? sha(idOf(index)) : hmac(idOf(index)));

const rank = ({ severity }: Report) => (severity === null ? 0 : WORST_FIRST.length - WORST_FIRST.indexOf(severity));

const savedBy = (found: Problem, index: number, one: Report) => {
  const heldFingerprint = heldFingerprintOf(found, index);
  const first = found.held.find(({ kind }) => kind !== "foreign");
  const firstId = first ? idOf(index, first.variant) : null;
  const stored = found.held.some(({ storedHmac }) => storedHmac) ? hmac(idOf(index)) : null;
  const seen = found.held.some(({ scan }) => scan !== "failed" && scan !== "later");
  const dismissed = isDismissal(found.decision);
  if (one.by === "id" && dismissed && !keepsDecision(found, one)) {
    return { fingerprint: hmac(heldFingerprint), id: idOf(index), hmac: hmac(heldFingerprint), seen: false };
  }
  if (one.by === "id") {
    const fingerprint = found.form === "old" && found.held.length > 0 ? sha(idOf(index)) : hmac(idOf(index));
    return { fingerprint, id: idOf(index), hmac: hmac(idOf(index)), seen };
  }
  if (found.held.length > 0 && !(dismissed && !keepsDecision(found, one))) {
    return {
      fingerprint: heldFingerprint,
      id: firstId ?? heldFingerprint,
      hmac: stored ?? (firstId === null ? null : hmac(firstId)),
      seen,
    };
  }
  return { fingerprint: hmac(heldFingerprint), id: heldFingerprint, hmac: hmac(heldFingerprint), seen: false };
};

type Candidate = { id: string; hmac: string | null };
type Expected = Omit<Saved, "id" | "hmac"> & { candidates: Candidate[] };

const expectedOf = ({ problems }: History): Expected[] => {
  const groups = new Map<string, { top: number; severity: string | null; seen: boolean; candidates: Candidate[] }>();
  problems.forEach((found, index) => {
    for (const one of found.reports) {
      const made = savedBy(found, index, one);
      const group = groups.get(made.fingerprint);
      const candidate = { id: made.id, hmac: made.hmac };
      if (!group || rank(one) > group.top) {
        groups.set(made.fingerprint, {
          top: rank(one),
          severity: one.severity,
          seen: made.seen,
          candidates: [candidate],
        });
      } else if (rank(one) === group.top) {
        group.candidates.push(candidate);
      }
    }
  });
  return [...groups.entries()]
    .map(([fingerprint, { top, severity, seen, candidates }]) => ({
      fingerprint,
      status: top === 0 ? "needs_validation" : "confirmed",
      severity,
      origin: seen ? "carried" : "new",
      candidates,
    }))
    .toSorted((a, b) => a.fingerprint.localeCompare(b.fingerprint));
};

let test: TestDb;
let tenantId: string;
let counter = 0;
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

beforeAll(async () => {
  test = await openTestDb();
  tenantId = (await seedTenant(test, "acme")).tenantId;
  sealer = await testSealer(tenantId);
  foreignSealer = await testSealer(FOREIGN_ACCOUNT);
  await learn(baseIds);
  await learn([...baseIds.map(sha), ...baseIds.map(hmac)]);
});

afterAll(async () => {
  await test.close();
});

const sealedId = async (kind: Held["kind"], id: string) => {
  if (kind === "plain") return id;
  return (kind === "sealed" ? sealer : foreignSealer).text(id);
};

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));

const driveFindings = async ({ problems }: History) => {
  counter += 1;
  const repoId = await seedRepo(test, tenantId, `https://github.com/octocat/r${counter}`);
  const abroadId = problems.some(({ abroad }) => abroad)
    ? await seedRepo(test, tenantId, `https://github.com/octocat/a${counter}`)
    : repoId;
  const [other] = await test.raw
    .insert(scanRepoBranches)
    .values({ tenantId, repoId, name: "other" })
    .returning({ id: scanRepoBranches.id });
  const main = await test.raw.query.scanRepoBranches.findFirst({ where: (t, { eq }) => eq(t.repoId, repoId) });
  const branchOf = (scan: Held["scan"]) => (scan === "other" ? other.id : (main?.id ?? null));
  let minute = 0;
  const scanRows: (typeof scans.$inferInsert)[] = [];
  const findingRows: (typeof scanFindings.$inferInsert)[] = [];
  const triageRows: (typeof scanFindingTriage.$inferInsert)[] = [];
  const hold = async (
    scanId: string,
    repo: string,
    status: "succeeded" | "failed",
    fingerprint: string,
    over: Partial<typeof scanFindings.$inferInsert>,
    late = false,
  ) => {
    minute += 1;
    const when = at(late ? 600 + minute : minute);
    scanRows.push(scanValues(tenantId, repo, scanId, when.toISOString(), { status, skill: "full" }));
    findingRows.push({
      tenantId,
      scanId,
      findingId: await sealer.text("held"),
      fingerprint,
      status: "confirmed",
      severity: "high",
      title: "t",
      class: "c",
      createdAt: when,
      ...over,
    });
  };
  for (const [index, found] of problems.entries()) {
    const fingerprint = heldFingerprintOf(found, index);
    for (const [slot, record] of found.held.entries()) {
      const scanId = `h${counter}-${index}-${slot}`;
      await hold(
        scanId,
        repoId,
        record.scan === "failed" ? "failed" : "succeeded",
        fingerprint,
        {
          findingId: await sealedId(record.kind, idOf(index, record.variant)),
          fingerprintHmac: record.storedHmac ? hmac(idOf(index)) : null,
          file: await sealer.textOrNull(record.files[0] ?? null),
          evidenceFilesJson: record.legacy ? null : await sealer.text(JSON.stringify(record.files)),
        },
        record.scan === "later",
      );
      const row = scanRows.at(-1);
      if (row) row.branchId = branchOf(record.scan);
    }
    if (found.decision !== "none") {
      triageRows.push(triageOf(repoId, fingerprint, found.decision));
    }
    if (found.abroad) {
      await hold(`x${counter}-${index}`, abroadId, "succeeded", fingerprint, {});
      triageRows.push(triageOf(abroadId, fingerprint, "false_positive"));
    }
  }
  minute += 1;
  const current = `c${counter}`;
  scanRows.push(scanValues(tenantId, repoId, current, at(minute).toISOString(), { status: "running", skill: "full" }));
  if (scanRows.length > 0) await test.raw.insert(scans).values(scanRows);
  if (findingRows.length > 0) await test.raw.insert(scanFindings).values(findingRows);
  if (triageRows.length > 0) await test.raw.insert(scanFindingTriage).values(triageRows);

  const rows = problems.flatMap((found, index) =>
    found.reports.map(async (one): Promise<ReportedFindingRow> => {
      const findingId = one.by === "id" ? idOf(index) : heldFingerprintOf(found, index);
      return {
        tenantId,
        scanId: current,
        findingId,
        fingerprint: await sha256Hex(findingId),
        status: one.severity === null ? "needs_validation" : "confirmed",
        severity: one.severity,
        title: "t",
        class: "c",
        file: one.files[0] ?? null,
        evidenceFiles: one.files,
      };
    }),
  );
  const saved = await run(sealFindingRowsSvc(test.http, sealer, tenantId, repoId, current, await Promise.all(rows)));
  return Promise.all(
    saved.map(async (row): Promise<Saved> => ({
      fingerprint: row.fingerprint,
      id: await sealer.open.text(row.findingId),
      hmac: row.fingerprintHmac ?? null,
      status: row.status,
      severity: row.severity ?? null,
      origin: row.origin ?? "new",
    })),
  );
};

const triageOf = (repoId: string, fingerprint: string, decision: Decision): typeof scanFindingTriage.$inferInsert => ({
  tenantId,
  repoId,
  fingerprint,
  status: decision === "accepted_risk" ? "accepted_risk" : decision === "none" ? "open" : decision,
  note: decision === "accepted_risk" ? "reason" : null,
  acceptedUntil: decision === "accepted_risk" ? new Date("2099-01-01T00:00:00Z") : null,
  duplicateOf: decision === "duplicate" ? "another" : null,
});

const fixedHistories = [
  { name: "found again by its fingerprint", history: only(problem()) },
  {
    name: "found again, an old fingerprint with no stored hmac",
    history: only(problem({ held: [heldRecord({ storedHmac: false })] })),
  },
  { name: "found again, a sealed fingerprint", history: only(problem({ form: "sealed" })) },
  {
    name: "first readable id after an unreadable one",
    history: only(
      problem({
        held: [heldRecord({ kind: "foreign", variant: 0 }), heldRecord({ variant: 1 }), heldRecord({ variant: 2 })],
      }),
    ),
  },
  { name: "no id is readable", history: only(problem({ held: [heldRecord({ kind: "foreign" })] })) },
  { name: "plain first id", history: only(problem({ held: [heldRecord({ kind: "plain", variant: 2 })] })) },
  { name: "dismissed in the same file", history: only(problem({ decision: "false_positive" })) },
  {
    name: "dismissed in another file",
    history: only(problem({ decision: "false_positive", reports: [report({ files: ["b.ts"] })] })),
  },
  {
    name: "accepted risk in another file",
    history: only(problem({ decision: "accepted_risk", reports: [report({ files: ["b.ts"] })] })),
  },
  {
    name: "duplicate in another file",
    history: only(problem({ decision: "duplicate", reports: [report({ files: ["b.ts"] })] })),
  },
  {
    name: "fixed by hand in another file keeps its fingerprint",
    history: only(problem({ decision: "fixed", reports: [report({ files: ["b.ts"] })] })),
  },
  {
    name: "dismissed, no file in the held records or the report",
    history: only(
      problem({ decision: "false_positive", held: [heldRecord({ files: [] })], reports: [report({ files: [] })] }),
    ),
  },
  {
    name: "dismissed, a file in the held records but none in the report",
    history: only(problem({ decision: "false_positive", reports: [report({ files: [] })] })),
  },
  {
    name: "dismissed, no file in the held records but one in the report",
    history: only(
      problem({
        decision: "accepted_risk",
        held: [heldRecord({ files: [] })],
        reports: [report({ files: ["a.ts"] })],
      }),
    ),
  },
  {
    name: "dismissed, the evidence listed in another order with a shared file",
    history: only(problem({ decision: "false_positive", reports: [report({ files: ["b.ts", "a.ts"] })] })),
  },
  {
    name: "dismissed, a file shared with the second held record only",
    history: only(
      problem({
        decision: "duplicate",
        held: [heldRecord({ files: ["a.ts"], variant: 1 }), heldRecord({ files: ["b.ts"], variant: 2 })],
        reports: [report({ files: ["b.ts"] })],
      }),
    ),
  },
  {
    name: "dismissed, no shared file among several",
    history: only(
      problem({
        decision: "false_positive",
        held: [heldRecord({ files: ["a.ts"] })],
        reports: [report({ files: ["b.ts"] })],
      }),
    ),
  },
  {
    name: "dismissed, a file shared that is not the first of the held record",
    history: only(
      problem({
        decision: "false_positive",
        held: [heldRecord({ files: ["a.ts", "b.ts"] })],
        reports: [report({ files: ["b.ts", "c.ts"] })],
      }),
    ),
  },
  {
    name: "dismissed, a held record with several files and none shared",
    history: only(
      problem({
        decision: "accepted_risk",
        held: [heldRecord({ files: ["a.ts", "b.ts"] })],
        reports: [report({ files: ["c.ts"] })],
      }),
    ),
  },
  {
    name: "dismissed, an old record that holds only its first file",
    history: only(
      problem({
        decision: "duplicate",
        held: [heldRecord({ files: ["a.ts", "b.ts"], legacy: true })],
        reports: [report({ files: ["b.ts"] })],
      }),
    ),
  },
  ...(["old", "sealed"] as const).flatMap((form) => [
    {
      name: `a dismissed id used again in another file, ${form} form`,
      history: only(problem({ form, decision: "false_positive", reports: [report({ by: "id", files: ["b.ts"] })] })),
    },
    {
      name: `a dismissed id found again in the same file, ${form} form`,
      history: only(problem({ form, decision: "accepted_risk", reports: [report({ by: "id" })] })),
    },
  ]),
  { name: "undecided in another file", history: only(problem({ reports: [report({ files: ["b.ts"] })] })) },
  {
    name: "confirmed beats a more severe unconfirmed record",
    history: only(problem({ reports: [report({ severity: null }), report({ severity: "low" })] })),
  },
  {
    name: "the more severe confirmed record wins",
    history: only(
      problem({ reports: [report({ severity: "low" }), report({ severity: "high" }), report({ severity: "medium" })] }),
    ),
  },
  { name: "a tie", history: only(problem({ reports: [report({ severity: "high" }), report({ severity: "high" })] })) },
  {
    name: "one problem under its id and its fingerprint, old form",
    history: only(problem({ reports: [report({ by: "id" }), report({ by: "fingerprint", severity: "low" })] })),
  },
  {
    name: "one problem under its id and its fingerprint, sealed form",
    history: only(
      problem({ form: "sealed", reports: [report({ by: "id", severity: "low" }), report({ by: "fingerprint" })] }),
    ),
  },
  { name: "an id found again over an old fingerprint", history: only(problem({ reports: [report({ by: "id" })] })) },
  {
    name: "an id found again over a sealed fingerprint",
    history: only(problem({ form: "sealed", reports: [report({ by: "id" })] })),
  },
  {
    name: "a new problem",
    history: only(problem({ held: [], reports: [report({ by: "id" })] })),
  },
  { name: "seen on another Branch", history: only(problem({ held: [heldRecord({ scan: "other" })] })) },
  { name: "held only by a later Scan", history: only(problem({ held: [heldRecord({ scan: "later" })] })) },
  {
    name: "held by a later and an earlier Scan",
    history: only(problem({ held: [heldRecord({ scan: "later", variant: 1 }), heldRecord({ variant: 2 })] })),
  },
  { name: "held only by a failed Scan", history: only(problem({ held: [heldRecord({ scan: "failed" })] })) },
  {
    name: "held only by a failed Scan, by id",
    history: only(problem({ held: [heldRecord({ scan: "failed" })], reports: [report({ by: "id" })] })),
  },
  {
    name: "a fingerprint only another Repo holds",
    history: only(problem({ held: [], abroad: true, reports: [report()] })),
  },
  {
    name: "a dismissal in another Repo does not reach this one",
    history: only(problem({ abroad: true, reports: [report({ files: ["b.ts"] })] })),
  },
];

oracleProperty<History, Expected[]>({
  id: "finding-identity",
  law: {
    statement:
      "A Finding a Scan reports under a fingerprint the Repo holds keeps that fingerprint and takes the first readable finding ID the Repo had for it, unless a decision of false positive, accepted risk or duplicate was made on it and the Finding shares no file with the Repo's records of it: then it is saved as new, under a fingerprint of its own, the Account's keyed hash of the held fingerprint. The same holds when it is reported by its own ID. A Finding shares a file when any file of its evidence, in any order, is any evidence file of any held record; a Finding with no file and held records with no file count as the same file. A Finding reported by its own ID is saved under the Repo's held fingerprint, old or keyed, so old and sealed fingerprints mean one Finding. Two records of one problem are saved once: the confirmed one first, then the more severe, and a tie may keep either. A saved Finding is seen again, `carried`, when an earlier succeeded Scan of the same Repo, on any Branch, holds its fingerprint; otherwise it is new. Another Repo's rows and decisions change nothing.",
    authority:
      "docs/adr/0018-sealed-account-data.md: Fingerprints, While the backfill runs; issue #676 (a finding found again keeps its fingerprint); issue #699 (seen again); issue #1245 (a dismissal never hides a different problem)",
    limits:
      "A held row's finding ID is plain, sealed by the Account or sealed by another Account. A report and a held record list up to two files each; a record kept before every file was stored holds its first file only. No accepted risk has ended: the sources are silent on that. One Account. The severity list is written out here on purpose: an oracle states its model on its own.",
  },
  owns: [
    "src/modules/scan-records/utils/identify-finding-rows.ts#identifiedRowsOf",
    "src/modules/scan-records/utils/identify-finding-rows.ts#withOrigin",
    "src/modules/scan-records/queries/held-finding-queries.ts#heldFindingsEffect",
    "src/modules/scan-records/queries/held-finding-queries.ts#findFingerprintsSeenBeforeEffect",
    "src/modules/scan-records/handlers/seal-finding-rows-svc.ts#sealFindingRowsSvc",
  ],
  histories: { arbitrary, runs: 40, fixedSeeds: [1], fixed: fixedHistories },
  model: (history) => expectedOf({ problems: history.problems.map(normalized) }),
  driver: async (history, observe) => {
    observe(
      "answer",
      (await driveFindings({ problems: history.problems.map(normalized) })).toSorted((a, b) =>
        a.fingerprint.localeCompare(b.fingerprint),
      ),
    );
  },
  check: (_, seen, expected) => {
    const observed = seen[0]?.value;
    const wanted = expected.map((entry, index) => {
      const row = savedList.safeParse(observed).data?.[index];
      const match = entry.candidates.find((one) => one.id === row?.id && one.hmac === row?.hmac) ?? entry.candidates[0];
      return {
        fingerprint: entry.fingerprint,
        id: match.id,
        hmac: match.hmac,
        status: entry.status,
        severity: entry.severity,
        origin: entry.origin,
      };
    });
    return differs("answer", "the Findings are saved as the rules say", observed, wanted) ?? pass;
  },
  calibrations: [
    {
      name: "a carried Finding turned into a new one is rejected",
      law: "the Findings are saved as the rules say",
      history: { fixed: "found again by its fingerprint" },
      corrupt: (trace) =>
        trace.map((seen) => ({
          ...seen,
          value: savedList.parse(seen.value).map((row) => ({ ...row, origin: "new" })),
        })),
    },
  ],
});
