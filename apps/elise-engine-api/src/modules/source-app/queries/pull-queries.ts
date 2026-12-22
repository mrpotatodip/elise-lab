import { and, desc, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import type { FindingSeverityValue, ScanStateValue } from "@repo/contracts/elise";
import { scanFindings, scans, tenantSourcePullScans } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import { liveScanStateSql } from "#/modules/scan-lifecycle";

export type PullKey = { tenantId: string; installId: string; repo: string; prNumber: number };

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
): Effect.Effect<string | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db.insert(tenantSourcePullScans).values(claim).onConflictDoNothing().returning({ id: tenantSourcePullScans.id }),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row?.id ?? null));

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

export type PullOfScan = PullKey & {
  headSha: string;
  newest: boolean;
  status: ScanStateValue;
  partial: boolean | null;
};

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
          status: scans.status,
          partial: scans.partial,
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
        newest: latest?.scanId === scanId,
        status: link.status,
        partial: link.partial,
      };
    },
    catch: toDbError,
  });

export const scanSeveritiesEffect = (
  db: AppDbType,
  tenantId: string,
  scanId: string,
): Effect.Effect<(FindingSeverityValue | null)[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ severity: scanFindings.severity })
        .from(scanFindings)
        .where(and(eq(scanFindings.tenantId, tenantId), eq(scanFindings.scanId, scanId))),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.map((row) => row.severity)));
