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
import { scanWritesAllowedOf } from "#/modules/scan-lifecycle";
import {
  lockedScanRowEffect,
  lockScanRepoEffect,
  scanRowEffect,
  writeScanRecordEffect,
} from "#/modules/scan-records/queries";
import type { NewFindingRow, RecordScanEnv, ScanBranch } from "#/modules/scan-records/types";
import { readScanResultsSvc, scanRecordOf, type ScanResults } from "./build-scan-record-svc";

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

const warnDropped = (scanId: string, state: ScanState) =>
  Effect.sync(() => console.warn(`scan records: ${scanId} has ended as ${state}, so its results are dropped`));

// -----
// Every succeeded scan belongs to the branch it read, so the
// branch page lists it. No scan writes the History. The report
// files are read and sealed first, with no lock held. Then one
// transaction locks the Repo row, then the Scan row (the order
// creating a Scan uses, so the two cannot deadlock), resolves the
// Branch under the Repo lock and writes the results, so the Scan
// cannot end (stalled or stopped) in between. An Ended Scan's
// results are dropped (ADR 0021).
// -----
export const recordScanTxSvc = (
  db: AppTxDbType,
  env: Pick<RecordScanEnv, "REPORTS" | "DATA_MASTER_KEY">,
  params: ScanParams,
  status: ScanState,
  error: string | null,
  usage: ScanUsage | null,
): Effect.Effect<void, DbError | ExternalError | ParseError> =>
  Effect.gen(function* () {
    const before = yield* scanRowEffect(db, params.accountId, params.scanId);
    if (scanWritesAllowedOf(before.status) !== "all") return yield* warnDropped(params.scanId, before.status);
    const sealed = yield* sealScanResultsSvc(db, env, params, before.repoId, status, error);
    yield* effectInCallback(
      (callback) => db.transaction(callback),
      (tx: AppTxDbType) =>
        Effect.gen(function* () {
          yield* lockScanRepoEffect(tx, params.accountId, before.repoId);
          const row = yield* lockedScanRowEffect(tx, params.accountId, params.scanId);
          if (scanWritesAllowedOf(row.status) !== "all") return yield* warnDropped(params.scanId, row.status);
          const outcome: ScanBranchOutcome =
            status === "succeeded"
              ? yield* resolveScanBranchEffect(tx, params.accountId, row.repoId, { name: row.branch, ref: row.ref })
              : { id: null, reason: null };
          const branch = { ...outcome, name: outcome.name ?? row.branch };
          const record = scanRecordOf(params, row.repoId, branch, status, sealed.error, usage, sealed.profile);
          yield* writeScanRecordEffect(tx, { scan: record.scan, findings: sealed.findings });
        }),
    );
  });

const sealScanResultsSvc = (
  db: AppTxDbType,
  env: Pick<RecordScanEnv, "REPORTS" | "DATA_MASTER_KEY">,
  params: ScanParams,
  repoId: string,
  status: ScanState,
  error: string | null,
): Effect.Effect<
  { profile: ScanResults | null; findings: NewFindingRow[]; error: string | null },
  DbError | ExternalError | ParseError
> =>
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
    const sealed = yield* sealScanResultsSvc(db, env, params, repoId, status, error);
    const record = scanRecordOf(params, repoId, branch, status, sealed.error, usage, sealed.profile);
    yield* writeScanRecordEffect(db, { scan: record.scan, findings: sealed.findings });
  });
