import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import { Effect } from "effect";
import {
  scanFiles,
  scanFindings,
  scanFindingTriage,
  scanRepos,
  scans,
  tenantSourcePullScans,
  tenantSourcePulls,
  tenantSourceRepoChecks,
} from "@repo/db-elise/schema";
import { DIFF_SCAN_LINES_FILE } from "#/constants";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { lastLiveAtOf, liveScanStateSql } from "#/modules/scan-lifecycle";
import { SOURCE_PULL_CLAIM_STALE_MS } from "#/modules/source-app/constants";
import { sameRepoNamed } from "#/modules/scan-ledger";
import { openAttackPath, type Unsealer } from "#/modules/sealed-data";
import type { PullKey, PullOfScan, ScannedFinding } from "#/modules/source-app/types";

const pullOf = (key: PullKey) =>
  and(
    eq(tenantSourcePullScans.tenantId, key.tenantId),
    eq(tenantSourcePullScans.installId, key.installId),
    eq(tenantSourcePullScans.repo, key.repo),
    eq(tenantSourcePullScans.prNumber, key.prNumber),
  );

export const claimPullScanEffect = (
  db: AppDbType,
  claim: PullKey & { headSha: string; baseRef: string },
  now: Date,
): Effect.Effect<string | null, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [fresh] = await db
        .insert(tenantSourcePullScans)
        .values(claim)
        .onConflictDoNothing()
        .returning({ id: tenantSourcePullScans.id });
      if (fresh) return fresh.id;
      const [adopted] = await db
        .update(tenantSourcePullScans)
        .set({ createdAt: now })
        .where(
          and(
            pullOf(claim),
            eq(tenantSourcePullScans.headSha, claim.headSha),
            eq(tenantSourcePullScans.baseRef, claim.baseRef),
            isNull(tenantSourcePullScans.scanId),
            lt(tenantSourcePullScans.createdAt, new Date(now.getTime() - SOURCE_PULL_CLAIM_STALE_MS)),
          ),
        )
        .returning({ id: tenantSourcePullScans.id });
      return adopted?.id ?? null;
    },
    catch: toDbError,
  });

export const claimedHeadsEffect = (db: AppDbType, key: PullKey): Effect.Effect<string[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ headSha: tenantSourcePullScans.headSha })
        .from(tenantSourcePullScans)
        .where(pullOf(key))
        .orderBy(desc(tenantSourcePullScans.createdAt), desc(tenantSourcePullScans.id)),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.map((row) => row.headSha)));

export const attachPullScanEffect = (db: AppDbType, claimId: string, scanId: string): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.update(tenantSourcePullScans).set({ scanId }).where(eq(tenantSourcePullScans.id, claimId)),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const releasePullClaimEffect = (db: AppDbType, claimId: string): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.delete(tenantSourcePullScans).where(eq(tenantSourcePullScans.id, claimId)),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const dropPullEffect = (db: AppDbType, key: PullKey): Effect.Effect<void, DbError> =>
  Effect.tryPromise({ try: () => db.delete(tenantSourcePullScans).where(pullOf(key)), catch: toDbError }).pipe(
    Effect.asVoid,
  );

export const livePullScanIdsEffect = (
  db: AppDbType,
  key: PullKey,
  exceptClaimId?: string,
): Effect.Effect<string[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ scanId: scans.id })
        .from(tenantSourcePullScans)
        .innerJoin(
          scans,
          and(eq(scans.id, tenantSourcePullScans.scanId), eq(scans.tenantId, tenantSourcePullScans.tenantId)),
        )
        .where(
          and(
            pullOf(key),
            liveScanStateSql(),
            exceptClaimId === undefined ? undefined : ne(tenantSourcePullScans.id, exceptClaimId),
          ),
        ),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.map((row) => row.scanId)));

export const pullOfScanEffect = (
  db: AppDbType,
  tenantId: string,
  scanId: string,
): Effect.Effect<PullOfScan | null, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [link] = await db
        .select({
          installId: tenantSourcePullScans.installId,
          repo: tenantSourcePullScans.repo,
          prNumber: tenantSourcePullScans.prNumber,
          headSha: tenantSourcePullScans.headSha,
          createdAt: tenantSourcePullScans.createdAt,
          commitSha: scans.commitSha,
          status: scans.status,
          partial: scans.partial,
          updatedAt: scans.updatedAt,
        })
        .from(tenantSourcePullScans)
        .innerJoin(
          scans,
          and(eq(scans.id, tenantSourcePullScans.scanId), eq(scans.tenantId, tenantSourcePullScans.tenantId)),
        )
        .where(and(eq(tenantSourcePullScans.tenantId, tenantId), eq(tenantSourcePullScans.scanId, scanId)));
      if (!link) return null;
      const key = { tenantId, installId: link.installId, repo: link.repo, prNumber: link.prNumber };
      const [latest] = await db
        .select({ scanId: tenantSourcePullScans.scanId })
        .from(tenantSourcePullScans)
        .where(pullOf(key))
        .orderBy(desc(tenantSourcePullScans.createdAt), desc(tenantSourcePullScans.id))
        .limit(1);
      return {
        ...key,
        headSha: link.headSha,
        commitSha: link.commitSha,
        newest: latest?.scanId === scanId,
        status: link.status,
        partial: link.partial,
        stalled: (link.status === "queued" || link.status === "running") && link.updatedAt < lastLiveAtOf(Date.now()),
      };
    },
    catch: toDbError,
  });

export const scannedFindingsEffect = (
  db: AppDbType,
  unsealer: Unsealer,
  tenantId: string,
  scanId: string,
): Effect.Effect<ScannedFinding[], DbError | ExternalError> =>
  Effect.gen(function* () {
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            findingId: scanFindings.findingId,
            status: scanFindings.status,
            severity: scanFindings.severity,
            estimatedSeverity: scanFindings.estimatedSeverity,
            title: scanFindings.title,
            file: scanFindings.file,
            line: scanFindings.line,
            attackPathJson: scanFindings.attackPathJson,
          })
          .from(scanFindings)
          .where(and(eq(scanFindings.tenantId, tenantId), eq(scanFindings.scanId, scanId))),
      catch: toDbError,
    });
    return yield* Effect.tryPromise({
      try: () =>
        Promise.all(
          rows.map(async ({ attackPathJson, ...row }) => ({
            ...row,
            findingId: await unsealer.text(row.findingId),
            title: await unsealer.text(row.title),
            file: await unsealer.textOrNull(row.file),
            path: ((await openAttackPath(unsealer, attackPathJson)) ?? []).map(({ file, line }) => ({ file, line })),
          })),
        ),
      catch: toExternalError,
    });
  });

export const changedLinesFileEffect = (
  db: AppDbType,
  tenantId: string,
  scanId: string,
): Effect.Effect<{ r2Key: string } | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ r2Key: scanFiles.r2Key })
        .from(scanFiles)
        .where(
          and(eq(scanFiles.tenantId, tenantId), eq(scanFiles.scanId, scanId), eq(scanFiles.name, DIFF_SCAN_LINES_FILE)),
        ),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows[0] ?? null));

export const decidedFindingIdsEffect = (
  db: AppDbType,
  unsealer: Unsealer,
  tenantId: string,
  scanId: string,
): Effect.Effect<Set<string>, DbError | ExternalError> =>
  Effect.gen(function* () {
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ findingId: scanFindings.findingId })
          .from(scanFindings)
          .innerJoin(scans, and(eq(scans.id, scanFindings.scanId), eq(scans.tenantId, scanFindings.tenantId)))
          .innerJoin(
            scanFindingTriage,
            and(
              eq(scanFindingTriage.tenantId, scans.tenantId),
              eq(scanFindingTriage.repoId, scans.repoId),
              eq(scanFindingTriage.fingerprint, scanFindings.fingerprint),
            ),
          )
          .where(
            and(
              eq(scanFindings.tenantId, tenantId),
              eq(scanFindings.scanId, scanId),
              or(
                eq(scanFindingTriage.status, "false_positive"),
                and(eq(scanFindingTriage.status, "accepted_risk"), gt(scanFindingTriage.acceptedUntil, new Date())),
              ),
            ),
          ),
      catch: toDbError,
    });
    const ids = yield* Effect.tryPromise({
      try: () => Promise.all(rows.map(({ findingId }) => unsealer.text(findingId))),
      catch: toExternalError,
    });
    return new Set(ids);
  });

const pullScanIdsOf = (db: AppDbType, where: ReturnType<typeof and>) =>
  Effect.tryPromise({
    try: () =>
      db
        .selectDistinct({ tenantId: scans.tenantId, scanId: scans.id })
        .from(scanFindings)
        .innerJoin(scans, and(eq(scans.id, scanFindings.scanId), eq(scans.tenantId, scanFindings.tenantId)))
        .innerJoin(
          tenantSourcePullScans,
          and(eq(tenantSourcePullScans.scanId, scans.id), eq(tenantSourcePullScans.tenantId, scans.tenantId)),
        )
        .leftJoin(
          scanFindingTriage,
          and(
            eq(scanFindingTriage.tenantId, scans.tenantId),
            eq(scanFindingTriage.repoId, scans.repoId),
            eq(scanFindingTriage.fingerprint, scanFindings.fingerprint),
          ),
        )
        .where(and(eq(scans.kind, "diff"), where)),
    catch: toDbError,
  });

export const pullScanIdsOfFindingEffect = (
  db: AppDbType,
  tenantId: string,
  repo: string,
  fingerprint: string,
): Effect.Effect<string[], DbError> =>
  pullScanIdsOf(
    db,
    and(
      eq(scans.tenantId, tenantId),
      eq(scanFindings.fingerprint, fingerprint),
      inArray(scans.repoId, db.select({ id: scanRepos.id }).from(scanRepos).where(sameRepoNamed(tenantId, repo))),
    ),
  ).pipe(Effect.map((rows) => rows.map((row) => row.scanId)));

const openPullScansOf = (db: AppDbType, where?: ReturnType<typeof and>) =>
  Effect.tryPromise({
    try: () =>
      db
        .selectDistinct({ tenantId: tenantSourcePullScans.tenantId, scanId: tenantSourcePullScans.scanId })
        .from(tenantSourcePullScans)
        .innerJoin(
          tenantSourcePulls,
          and(
            eq(tenantSourcePulls.tenantId, tenantSourcePullScans.tenantId),
            eq(tenantSourcePulls.installId, tenantSourcePullScans.installId),
            eq(tenantSourcePulls.repo, tenantSourcePullScans.repo),
            eq(tenantSourcePulls.prNumber, tenantSourcePullScans.prNumber),
          ),
        )
        .where(and(isNotNull(tenantSourcePullScans.scanId), where)),
    catch: toDbError,
  }).pipe(
    Effect.map((rows) => rows.flatMap(({ tenantId, scanId }) => (scanId === null ? [] : [{ tenantId, scanId }]))),
  );

export const pullScansToRecheckEffect = (
  db: AppDbType,
): Effect.Effect<{ tenantId: string; scanId: string }[], DbError> => openPullScansOf(db);

export const pullScansOfRunnerEffect = (
  db: AppDbType,
  tenantId: string,
  runnerId: string,
): Effect.Effect<{ tenantId: string; scanId: string }[], DbError> =>
  openPullScansOf(
    db,
    and(
      eq(tenantSourcePullScans.tenantId, tenantId),
      inArray(
        tenantSourcePullScans.repo,
        db
          .select({ repo: tenantSourceRepoChecks.repo })
          .from(tenantSourceRepoChecks)
          .where(and(eq(tenantSourceRepoChecks.tenantId, tenantId), eq(tenantSourceRepoChecks.runnerId, runnerId))),
      ),
    ),
  );
