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
import type { RecordScanEnv, ScanResultsPort, SealedScanResults } from "#/modules/scan-records/types";
import { sealerEffect, sealFixCheckAnswers } from "#/modules/sealed-data";
import type { ScanParams, ScanState } from "#/schemas";
import { readScanResultsSvc, scanRecordOf } from "./build-scan-record-svc";
import { sealFindingRowsSvc } from "./seal-finding-rows-svc";

export const sealScanResultsSvc = (
  db: AppTxDbType,
  env: Pick<RecordScanEnv, "REPORTS" | "DATA_MASTER_KEY">,
  params: ScanParams,
  repoId: string,
  status: ScanState,
  error: string | null,
  verifyOnly = false,
): Effect.Effect<SealedScanResults, DbError | ExternalError | ParseError> =>
  Effect.gen(function* () {
    const sealer = yield* sealerEffect(db, env.DATA_MASTER_KEY, params.accountId);
    const read = yield* readScanResultsSvc(env.REPORTS, params, status, sealer.open, verifyOnly);
    const answers = read?.fixCheckAnswers;
    const profile =
      read && answers
        ? {
            ...read,
            fixCheckAnswers: yield* Effect.tryPromise({
              try: () => sealFixCheckAnswers(sealer, answers),
              catch: toExternalError,
            }),
          }
        : read;
    const rows = profile?.findings ?? [];
    const findings = yield* sealFindingRowsSvc(db, sealer, params.accountId, repoId, params.scanId, rows);
    const sealedError = yield* Effect.tryPromise({
      try: () => sealer.textOrNull(error),
      catch: toExternalError,
    });
    return { profile, findings, error: sealedError };
  });

export const neonScanResults = (
  db: AppTxDbType,
  env: Pick<RecordScanEnv, "REPORTS" | "DATA_MASTER_KEY">,
): ScanResultsPort => ({
  scanOf: (params) => scanRowEffect(db, params.accountId, params.scanId),
  write: (params, target, results, mayWrite) =>
    Effect.gen(function* () {
      const { verifyOnly } = yield* scanRowEffect(db, params.accountId, params.scanId);
      const sealed = yield* sealScanResultsSvc(
        db,
        env,
        params,
        target.repoId,
        results.status,
        results.error,
        verifyOnly,
      );
      return yield* effectInCallback(
        (callback) => db.transaction(callback),
        (tx: AppTxDbType) =>
          Effect.gen(function* () {
            yield* lockScanRepoEffect(tx, params.accountId, target.repoId);
            const row = yield* lockedScanRowEffect(tx, params.accountId, params.scanId);
            if (!mayWrite(row.status)) return { written: false, status: row.status };
            const outcome: ScanBranchOutcome =
              results.status !== "succeeded"
                ? { id: null, reason: null }
                : row.kind === "diff"
                  ? { id: null, reason: "this is a diff Scan of a pull request, so it adds nothing to a branch" }
                  : row.fixCheckOf !== null
                    ? {
                        id: null,
                        reason: `this is a fix check of Scan ${row.fixCheckOf}, so it adds nothing to a branch`,
                      }
                    : yield* resolveScanBranchEffect(tx, params.accountId, row.repoId, {
                        name: row.branch,
                        ref: row.ref,
                      });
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
