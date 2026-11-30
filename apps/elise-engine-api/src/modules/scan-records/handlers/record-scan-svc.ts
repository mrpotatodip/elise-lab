import { Effect } from "effect";
import type { ScanUsage } from "@repo/contracts/elise";
import { poolConnect, type AppTxDbType } from "#/lib/db-connection";
import {
  effectInCallback,
  toExternalError,
  type DbError,
  type ExternalError,
  type ParseError,
} from "#/lib/effect-query";
import { sealerEffect } from "#/modules/sealed-data";
import { sealFindingRowsSvc } from "./seal-finding-rows-svc";
import type { ScanParams, ScanState } from "#/schemas";
import { resolveScanBranchEffect, type ScanBranchOutcome } from "#/modules/branches";
import { lockedScanRowEffect, writeScanRecordEffect } from "#/modules/scan-records/queries";
import type { RecordScanEnv, ScanBranch } from "#/modules/scan-records/types";
import { buildScanRecordSvc } from "./build-scan-record-svc";

export const recordScanSvc = (
  env: RecordScanEnv,
  params: ScanParams,
  status: ScanState,
  error: string | null,
  usage: ScanUsage | null,
): Effect.Effect<void, DbError | ExternalError | ParseError> =>
  Effect.gen(function* () {
    if (!env.DATABASE_URL) {
      yield* Effect.sync(() => console.warn("scan records: DATABASE_URL is not set, so the scan is not recorded"));
      return;
    }
    const { db, close } = poolConnect(env.DATABASE_URL);
    yield* recordScanTxSvc(db, env, params, status, error, usage).pipe(Effect.ensuring(Effect.promise(close)));
  });

// -----
// Every succeeded scan belongs to the branch it read, so the
// branch page lists it. No scan writes the History. The Scan row
// is read and locked, and the results written, in one transaction,
// so the Scan cannot end (stalled or stopped) in between. An Ended
// Scan's results are dropped (ADR 0021).
// -----
export const recordScanTxSvc = (
  db: AppTxDbType,
  env: Pick<RecordScanEnv, "REPORTS" | "DATA_MASTER_KEY">,
  params: ScanParams,
  status: ScanState,
  error: string | null,
  usage: ScanUsage | null,
): Effect.Effect<void, DbError | ExternalError | ParseError> =>
  effectInCallback(
    (callback) => db.transaction(callback),
    (tx: AppTxDbType) =>
      Effect.gen(function* () {
        const row = yield* lockedScanRowEffect(tx, params.accountId, params.scanId);
        if (row.status !== "queued" && row.status !== "running") {
          yield* Effect.sync(() =>
            console.warn(`scan records: ${params.scanId} has ended as ${row.status}, so its results are dropped`),
          );
          return;
        }
        const outcome: ScanBranchOutcome =
          status === "succeeded"
            ? yield* resolveScanBranchEffect(tx, params.accountId, row.repoId, { name: row.branch, ref: row.ref })
            : { id: null, reason: null };
        yield* recordSealedScanSvc(
          tx,
          env,
          params,
          row.repoId,
          { ...outcome, name: outcome.name ?? row.branch },
          status,
          error,
          usage,
        );
      }),
  );

export const recordSealedScanSvc = (
  db: AppTxDbType,
  env: Pick<RecordScanEnv, "REPORTS" | "DATA_MASTER_KEY">,
  params: ScanParams,
  repoId: string,
  branch: ScanBranch,
  status: ScanState,
  error: string | null,
  usage: ScanUsage | null,
): Effect.Effect<void, DbError | ExternalError | ParseError> =>
  Effect.gen(function* () {
    const sealer = yield* sealerEffect(db, env.DATA_MASTER_KEY, params.accountId);
    const record = yield* buildScanRecordSvc(env.REPORTS, params, repoId, branch, status, error, usage, sealer.open);
    const findings = yield* sealFindingRowsSvc(db, sealer, params.accountId, repoId, record.findings);
    const sealedError = yield* Effect.tryPromise({
      try: () => sealer.textOrNull(record.scan.error ?? null),
      catch: toExternalError,
    });
    yield* writeScanRecordEffect(db, { scan: { ...record.scan, error: sealedError }, findings });
  });
