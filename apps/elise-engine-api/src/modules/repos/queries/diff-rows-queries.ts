import { and, desc, eq, inArray, lt, type SQL } from "drizzle-orm";
import { Effect } from "effect";
import type { DiffEntry, FixCheckEntry, ScanDiff, ScanFixCheck } from "@repo/contracts/elise";
import { scanFindings, scans, type FixCheckProblem, type StoredFixCheckAnswer } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { SCAN_RECORDS_PROFILE_SKILL } from "#/lib/profile-skill";
import { fixCheckAnswerOf } from "#/modules/repos/utils";
import { openFixCheckAnswers, type Unsealer } from "#/modules/sealed-data";

export const entryOf = (row: {
  fingerprint: string;
  status: DiffEntry["status"];
  severity: DiffEntry["severity"];
  title: string;
  class: string;
  file: string | null;
  line: number | null;
}): DiffEntry => ({
  fingerprint: row.fingerprint,
  status: row.status,
  severity: row.severity,
  title: row.title,
  class: row.class,
  file: row.file,
  line: row.line,
});

export const diffRowsEffect = (
  db: AppDbType,
  where: SQL | undefined,
  unsealer: Unsealer,
): Effect.Effect<(DiffEntry & Pick<typeof scanFindings.$inferSelect, "origin">)[], DbError> =>
  Effect.tryPromise({
    try: async () => {
      const found = await db
        .selectDistinctOn([scanFindings.fingerprint], {
          fingerprint: scanFindings.fingerprint,
          status: scanFindings.status,
          severity: scanFindings.severity,
          title: scanFindings.title,
          class: scanFindings.class,
          file: scanFindings.file,
          line: scanFindings.line,
          origin: scanFindings.origin,
        })
        .from(scanFindings)
        .innerJoin(scans, eq(scans.id, scanFindings.scanId))
        .where(where)
        .orderBy(scanFindings.fingerprint, desc(scans.createdAt), desc(scans.id));
      return Promise.all(
        found.map(async (row) => ({
          ...row,
          title: await unsealer.text(row.title),
          class: await unsealer.text(row.class),
          file: await unsealer.textOrNull(row.file),
        })),
      );
    },
    catch: toDbError,
  });

const verifiedDiffEffect = (
  scan: typeof scans.$inferSelect & { fixCheckOf: string },
  problems: readonly FixCheckProblem[],
  onBranch: ReadonlyMap<string, DiffEntry>,
  unsealer: Unsealer,
): Effect.Effect<ScanDiff, ExternalError> =>
  Effect.tryPromise({
    try: () => openFixCheckAnswers(unsealer, scan.fixCheckAnswers ?? []),
    catch: toExternalError,
  }).pipe(Effect.map((opened) => verifiedDiffOf(scan, problems, onBranch, opened)));

const verifiedDiffOf = (
  scan: typeof scans.$inferSelect & { fixCheckOf: string },
  problems: readonly FixCheckProblem[],
  onBranch: ReadonlyMap<string, DiffEntry>,
  opened: readonly StoredFixCheckAnswer[],
): ScanDiff => {
  const stored = new Map(opened.map((answer) => [answer.fingerprint, answer]));
  const answers = problems.flatMap((problem) => {
    const row = onBranch.get(problem.fingerprint);
    return row === undefined
      ? []
      : [{ ...entryOf(row), ...fixCheckAnswerOf(problem, stored.get(problem.fingerprint)) }];
  });
  const answered = (answer: FixCheckEntry["answer"]) => answers.filter((one) => one.answer === answer).map(entryOf);
  const fixCheck: ScanFixCheck = {
    firstScanId: scan.fixCheckOf,
    foundAgain: answered("still_there"),
    notFound: answered("fix_seen"),
    notRechecked: answered("cant_tell"),
    answers,
  };
  return {
    scanId: scan.id,
    previousScanId: scan.fixCheckOf,
    new: [],
    stillOpen: [],
    regressed: [],
    fixed: [],
    notRechecked: fixCheck.notRechecked,
    fixCheck,
  };
};

export const fixCheckDiffEffect = (
  db: AppDbType,
  tenantId: string,
  scan: typeof scans.$inferSelect & { fixCheckOf: string },
  unsealer: Unsealer,
): Effect.Effect<ScanDiff, DbError | ExternalError> =>
  Effect.gen(function* () {
    const [first] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ branchId: scans.branchId })
          .from(scans)
          .where(and(eq(scans.tenantId, tenantId), eq(scans.id, scan.fixCheckOf))),
      catch: toDbError,
    });
    const problems = scan.fixCheckProblems ?? [];
    const current = yield* diffRowsEffect(db, and(eq(scans.tenantId, tenantId), eq(scans.id, scan.id)), unsealer);
    const branchId = first?.branchId ?? null;
    const onTheBranch =
      branchId === null
        ? undefined
        : and(
            eq(scans.tenantId, tenantId),
            eq(scans.branchId, branchId),
            eq(scans.status, "succeeded"),
            eq(scans.skill, SCAN_RECORDS_PROFILE_SKILL),
          );
    const listed =
      onTheBranch === undefined || problems.length === 0
        ? []
        : yield* diffRowsEffect(
            db,
            and(
              onTheBranch,
              inArray(
                scanFindings.fingerprint,
                problems.map((row) => row.fingerprint),
              ),
            ),
            unsealer,
          );
    const seenEarlier =
      onTheBranch === undefined || current.length === 0
        ? []
        : yield* Effect.tryPromise({
            try: () =>
              db
                .selectDistinct({ fingerprint: scanFindings.fingerprint })
                .from(scanFindings)
                .innerJoin(scans, eq(scans.id, scanFindings.scanId))
                .where(
                  and(
                    onTheBranch,
                    lt(scans.createdAt, scan.createdAt),
                    inArray(
                      scanFindings.fingerprint,
                      current.map((row) => row.fingerprint),
                    ),
                  ),
                ),
            catch: toDbError,
          });
    const onBranch = new Map(listed.map((row) => [row.fingerprint, row]));
    if (scan.verifyOnly) return yield* verifiedDiffEffect(scan, problems, onBranch, unsealer);
    const old = new Set([...problems, ...seenEarlier].map((row) => row.fingerprint));
    const here = new Map(current.map((row) => [row.fingerprint, row]));
    const answers = new Map((scan.openProblemChecks ?? []).map((check) => [check.fingerprint, check.answer]));

    const fixCheck: ScanFixCheck = {
      firstScanId: scan.fixCheckOf,
      foundAgain: [],
      notFound: [],
      notRechecked: [],
    };
    for (const { fingerprint, given } of problems) {
      const seen = here.get(fingerprint);
      const row = seen ?? onBranch.get(fingerprint);
      if (row === undefined) continue;
      const answer = given ? answers.get(fingerprint) : undefined;
      if (seen !== undefined || answer === "still_there") fixCheck.foundAgain.push(entryOf(row));
      else (answer === "gone" ? fixCheck.notFound : fixCheck.notRechecked).push(entryOf(row));
    }
    return {
      scanId: scan.id,
      previousScanId: scan.fixCheckOf,
      new: current.filter((row) => !old.has(row.fingerprint)).map(entryOf),
      stillOpen: current.filter((row) => old.has(row.fingerprint)).map(entryOf),
      regressed: [],
      fixed: [],
      notRechecked: fixCheck.notRechecked,
      fixCheck,
    };
  });
