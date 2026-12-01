import { Effect } from "effect";
import type { AppTxDbType } from "#/lib/db-connection";
import {
  effectInCallback,
  toExternalError,
  type DbError,
  type ExternalError,
  type ParseError,
} from "#/lib/effect-query";
import { resolveScanBranchEffect, type ScanBranchOutcome } from "#/modules/branches";
import {
  lockedScanRowEffect,
  lockScanRepoEffect,
  scanRowEffect,
  writeScanRecordEffect,
} from "#/modules/scan-records/queries";
import type { NewFindingRow, RecordScanEnv, ScanResultsPort } from "#/modules/scan-records/types";
import { sealerEffect } from "#/modules/sealed-data";
import type { ScanParams, ScanState } from "#/schemas";
import { readScanResultsSvc, scanRecordOf, type ScanResults } from "./build-scan-record-svc";
import { sealFindingRowsSvc } from "./seal-finding-rows-svc";

export type SealedScanResults = { profile: ScanResults | null; findings: NewFindingRow[]; error: string | null };

export const sealScanResultsSvc = (
  db: AppTxDbType,
  env: Pick<RecordScanEnv, "REPORTS" | "DATA_MASTER_KEY">,
  params: ScanParams,
  repoId: string,
  status: ScanState,
  error: string | null,
): Effect.Effect<SealedScanResults, DbError | ExternalError | ParseError> =>
  Effect.gen(function* () {
    const sealer = yield* sealerEffect(db, env.DATA_MASTER_KEY, params.accountId);
    const profile = yield* readScanResultsSvc(env.REPORTS, params, status, sealer.open);
    const findings = yield* sealFindingRowsSvc(db, sealer, params.accountId, repoId, profile?.findings ?? []);
    const sealedError = yield* Effect.tryPromise({
      try: () => sealer.textOrNull(error),
      catch: toExternalError,
    });
    return { profile, findings, error: sealedError };
  });

// -----
// The Neon results port. The report files are read and sealed
// first, with no lock held. Then one transaction locks the Repo
// row, then the Scan row (the order creating a Scan uses, so the
// two cannot deadlock), asks `mayWrite` again (an Ended Scan's
// results are dropped, ADR 0021), resolves the Branch under the
// Repo lock and writes the results, so the Scan cannot end
// (stalled or stopped) in between. Every succeeded Scan
// belongs to the Branch it read, so the Branch page lists it. No
// Scan writes the History.
// -----
export const neonScanResults = (
  db: AppTxDbType,
  env: Pick<RecordScanEnv, "REPORTS" | "DATA_MASTER_KEY">,
): ScanResultsPort => ({
  scanOf: (params) => scanRowEffect(db, params.accountId, params.scanId),
  write: (params, target, results, mayWrite) =>
    Effect.gen(function* () {
      const sealed = yield* sealScanResultsSvc(db, env, params, target.repoId, results.status, results.error);
      return yield* effectInCallback(
        (callback) => db.transaction(callback),
        (tx: AppTxDbType) =>
          Effect.gen(function* () {
            yield* lockScanRepoEffect(tx, params.accountId, target.repoId);
            const row = yield* lockedScanRowEffect(tx, params.accountId, params.scanId);
            if (!mayWrite(row.status)) return { written: false, status: row.status };
            const outcome: ScanBranchOutcome =
              results.status === "succeeded"
                ? yield* resolveScanBranchEffect(tx, params.accountId, row.repoId, { name: row.branch, ref: row.ref })
                : { id: null, reason: null };
            const branch = { ...outcome, name: outcome.name ?? row.branch };
            const record = scanRecordOf(
              params,
              row.repoId,
              branch,
              results.status,
              sealed.error,
              results.usage,
              sealed.profile,
            );
            yield* writeScanRecordEffect(tx, { scan: record.scan, findings: sealed.findings });
            return { written: true, status: row.status };
          }),
      );
    }),
});
