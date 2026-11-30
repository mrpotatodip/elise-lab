import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import type { ScanStateValue } from "@repo/contracts/elise";
import { scanFindings, scanRepos, scans } from "@repo/db-elise/schema";
import { toDbError, type DbError } from "#/lib/effect-query";
import type { AppDbType, AppTxDbType } from "#/lib/db-connection";
import type { ScanRecord } from "#/modules/scan-records/types";

// -----
// The repo a scan belongs to, the branch it read and the state
// it is in now, from the scans row made when it was queued. The
// row stays locked until the caller's transaction ends.
// -----
export type ScanRowOf = { repoId: string; status: ScanStateValue; branch: string | null; ref: string | null };

const scanRowQuery = (db: AppDbType, tenantId: string, scanId: string) =>
  db
    .select({ repoId: scans.repoId, status: scans.status, branch: scans.branch, ref: scans.ref })
    .from(scans)
    .where(and(eq(scans.tenantId, tenantId), eq(scans.id, scanId)));

const rowOrThrow = (scanId: string, row: ScanRowOf | undefined): ScanRowOf => {
  if (!row) throw new Error(`scan ${scanId} has no row to take its repo from`);
  return row;
};

export const scanRowEffect = (db: AppDbType, tenantId: string, scanId: string): Effect.Effect<ScanRowOf, DbError> =>
  Effect.tryPromise({
    try: async () => rowOrThrow(scanId, (await scanRowQuery(db, tenantId, scanId))[0]),
    catch: toDbError,
  });

export const lockedScanRowEffect = (
  db: AppDbType,
  tenantId: string,
  scanId: string,
): Effect.Effect<ScanRowOf, DbError> =>
  Effect.tryPromise({
    try: async () => rowOrThrow(scanId, (await scanRowQuery(db, tenantId, scanId).for("update"))[0]),
    catch: toDbError,
  });

export const lockScanRepoEffect = (db: AppDbType, tenantId: string, repoId: string): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: async () => {
      await db
        .select({ id: scanRepos.id })
        .from(scanRepos)
        .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId)))
        .for("update");
    },
    catch: toDbError,
  });

export const writeScanRecordEffect = (db: AppTxDbType, record: ScanRecord): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const { scan, findings: rows } = record;
      const upsert = (tx: AppDbType) =>
        tx
          .insert(scans)
          .values(scan)
          .onConflictDoUpdate({
            target: scans.id,
            set: {
              status: scan.status,
              step: null,
              error: scan.error,
              branch: scan.branch,
              branchId: scan.branchId,
              untrackedReason: scan.untrackedReason,
              finishedAt: scan.finishedAt,
              partial: scan.partial,
              profileMet: scan.profileMet,
              inputTokens: scan.inputTokens,
              outputTokens: scan.outputTokens,
              cacheReadTokens: scan.cacheReadTokens,
              cacheWriteTokens: scan.cacheWriteTokens,
              costUsd: scan.costUsd,
              phaseUsage: scan.phaseUsage,
              openProblemChecks: scan.openProblemChecks,
              turns: scan.turns,
              durationMs: scan.durationMs,
              recordedAt: new Date(),
            },
          });
      // -----
      // One transaction (a savepoint inside the record step's own):
      // the scan and its findings change together or not at all.
      // -----
      await db.transaction(async (tx) => {
        await upsert(tx);
        await tx.delete(scanFindings).where(eq(scanFindings.scanId, scan.id));
        if (rows.length > 0) await tx.insert(scanFindings).values(rows);
      });
    },
    catch: toDbError,
  });
