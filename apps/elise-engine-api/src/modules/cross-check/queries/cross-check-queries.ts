import { and, eq, gt, inArray, isNotNull, isNull, max, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { CrossCheckRepoName } from "@repo/contracts/elise";
import {
  crossCheckRunnerJobs,
  scanCrossCheckVerdicts,
  scanFindings,
  scanFindingTriage,
  scanRepos,
  scans,
  tenantProjects,
} from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import type { FindingOwner, NewerScan, SealedVerdictRow, StoredVerdict } from "#/modules/cross-check/types";
import { findingKey } from "#/modules/cross-check/utils";
import { notDiffScanSql } from "#/modules/scan-lifecycle";

export const projectRepoIdsEffect = (
  db: AppDbType,
  tenantId: string,
  projectId: string,
): Effect.Effect<Set<string> | null, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [project] = await db
        .select({ id: tenantProjects.id })
        .from(tenantProjects)
        .where(and(eq(tenantProjects.id, projectId), eq(tenantProjects.tenantId, tenantId)));
      if (!project) return null;
      const members = await db
        .select({ id: scanRepos.id })
        .from(scanRepos)
        .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.projectId, projectId), isNull(scanRepos.removedAt)));
      return new Set(members.map((member) => member.id));
    },
    catch: toDbError,
  });

export const heldFindingStatesEffect = (
  db: AppDbType,
  tenantId: string,
  pairs: readonly { repoId: string; fingerprint: string }[],
): Effect.Effect<Map<string, boolean>, DbError> =>
  pairs.length === 0
    ? Effect.succeed(new Map())
    : Effect.tryPromise({
        try: () =>
          db
            .selectDistinct({
              repoId: scans.repoId,
              fingerprint: scanFindings.fingerprint,
              decision: scanFindingTriage.status,
            })
            .from(scanFindings)
            .innerJoin(scans, eq(scans.id, scanFindings.scanId))
            .leftJoin(
              scanFindingTriage,
              and(
                eq(scanFindingTriage.tenantId, scanFindings.tenantId),
                eq(scanFindingTriage.repoId, scans.repoId),
                eq(scanFindingTriage.fingerprint, scanFindings.fingerprint),
              ),
            )
            .where(
              and(
                eq(scanFindings.tenantId, tenantId),
                inArray(scans.repoId, [...new Set(pairs.map((pair) => pair.repoId))]),
                inArray(scanFindings.fingerprint, [...new Set(pairs.map((pair) => pair.fingerprint))]),
              ),
            ),
        catch: toDbError,
      }).pipe(
        Effect.map(
          (rows) =>
            new Map(
              rows.map((row) => [
                findingKey(row.repoId, row.fingerprint),
                row.decision === null || row.decision === "open",
              ]),
            ),
        ),
      );

export const upsertVerdictsEffect = (
  db: AppDbType,
  tenantId: string,
  rows: readonly SealedVerdictRow[],
  now: Date,
): Effect.Effect<void, DbError> =>
  rows.length === 0
    ? Effect.void
    : Effect.tryPromise({
        try: async () => {
          await db
            .insert(scanCrossCheckVerdicts)
            .values(
              rows.map((row) => ({
                tenantId,
                repoId: row.repoId,
                fingerprint: row.fingerprint,
                verdict: row.verdict,
                citationsJson: row.citationsJson,
                note: row.note,
                commitsJson: row.commits,
                judgedAt: now,
              })),
            )
            .onConflictDoUpdate({
              target: [
                scanCrossCheckVerdicts.tenantId,
                scanCrossCheckVerdicts.repoId,
                scanCrossCheckVerdicts.fingerprint,
              ],
              set: {
                verdict: sql`excluded.verdict`,
                citationsJson: sql`excluded.citations_json`,
                note: sql`excluded.note`,
                commitsJson: sql`excluded.commits_json`,
                judgedAt: sql`excluded.judged_at`,
              },
            });
        },
        catch: toDbError,
      });

export const newerScansEffect = (
  db: AppDbType,
  tenantId: string,
  repoIds: readonly string[],
  since: Date,
): Effect.Effect<NewerScan[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ repoId: scans.repoId, branch: scans.branch, commitSha: scans.commitSha, createdAt: scans.createdAt })
        .from(scans)
        .where(
          and(
            eq(scans.tenantId, tenantId),
            inArray(scans.repoId, [...repoIds]),
            eq(scans.status, "succeeded"),
            notDiffScanSql(),
            isNotNull(scans.commitSha),
            gt(scans.createdAt, since),
          ),
        ),
    catch: toDbError,
  });

export const lastRunFinishedEffect = (
  db: AppDbType,
  tenantId: string,
  repoIds: readonly string[],
): Effect.Effect<Map<string, Date>, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ repoId: scanRepos.id, finishedAt: max(crossCheckRunnerJobs.finishedAt) })
        .from(scanRepos)
        .innerJoin(crossCheckRunnerJobs, eq(crossCheckRunnerJobs.projectId, scanRepos.projectId))
        .where(
          and(
            eq(scanRepos.tenantId, tenantId),
            inArray(scanRepos.id, [...repoIds]),
            eq(crossCheckRunnerJobs.state, "succeeded"),
          ),
        )
        .groupBy(scanRepos.id),
    catch: toDbError,
  }).pipe(
    Effect.map(
      (rows) =>
        new Map(rows.flatMap((row) => (row.finishedAt === null ? [] : [[row.repoId, row.finishedAt] as const]))),
    ),
  );

export const repoNamesEffect = (
  db: AppDbType,
  tenantId: string,
  repoIds: readonly string[],
): Effect.Effect<CrossCheckRepoName[], DbError> =>
  repoIds.length === 0
    ? Effect.succeed([])
    : Effect.tryPromise({
        try: () =>
          db
            .select({ repoId: scanRepos.id, repo: scanRepos.url })
            .from(scanRepos)
            .where(and(eq(scanRepos.tenantId, tenantId), inArray(scanRepos.id, [...repoIds]))),
        catch: toDbError,
      });

export const findingOwnersEffect = (
  db: AppDbType,
  tenantId: string,
  findingIds: readonly string[],
): Effect.Effect<FindingOwner[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ id: scanFindings.id, repoId: scans.repoId })
        .from(scanFindings)
        .innerJoin(scans, eq(scans.id, scanFindings.scanId))
        .where(and(eq(scanFindings.tenantId, tenantId), inArray(scanFindings.id, [...findingIds]))),
    catch: toDbError,
  });

export const storedVerdictsEffect = (
  db: AppDbType,
  tenantId: string,
  repoIds: readonly string[],
  fingerprints: readonly string[],
): Effect.Effect<StoredVerdict[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select()
        .from(scanCrossCheckVerdicts)
        .where(
          and(
            eq(scanCrossCheckVerdicts.tenantId, tenantId),
            inArray(scanCrossCheckVerdicts.repoId, [...repoIds]),
            inArray(scanCrossCheckVerdicts.fingerprint, [...fingerprints]),
          ),
        ),
    catch: toDbError,
  });
