import { Effect } from "effect";
import type { ScanUsage } from "@repo/contracts/elise";
import { poolConnect, type AppTxDbType } from "#/lib/db-connection";
import type { DbError, ExternalError, ParseError } from "#/lib/effect-query";
import { log } from "#/lib/log";
import type { ScanParams, ScanState } from "#/schemas";
import { scanWritesAllowedOf } from "#/modules/scan-lifecycle";
import { writeScanRecordEffect } from "#/modules/scan-records/queries";
import type { RecordScanEnv, ScanBranch, ScanResultsPort, ScanResultsToWrite } from "#/modules/scan-records/types";
import { scanRecordOf } from "./build-scan-record-svc";
import { neonScanResults, sealScanResultsSvc } from "./neon-scan-results";

export const recordScanSvc = (
  env: RecordScanEnv,
  params: ScanParams,
  status: ScanState,
  error: string | null,
  usage: ScanUsage | null,
): Effect.Effect<void, DbError | ExternalError | ParseError> =>
  Effect.gen(function* () {
    if (!env.DATABASE_URL) {
      yield* Effect.sync(() => log.warn("scan records: DATABASE_URL is not set, so the scan is not recorded"));
      return;
    }
    const { db, close } = poolConnect(env.DATABASE_URL);
    yield* recordScanTxSvc(db, env, params, status, error, usage).pipe(Effect.ensuring(Effect.promise(close)));
  });

const warnDropped = ({ scanId, accountId }: ScanParams, state: ScanState) =>
  Effect.sync(() =>
    log.warn("scan records: the scan has ended, so its results are dropped", { scanId, accountId, state }),
  );

const mayWriteResults = (state: ScanState) => scanWritesAllowedOf(state) === "all";

export const recordScanResultsSvc = (
  port: ScanResultsPort,
  params: ScanParams,
  results: ScanResultsToWrite,
): Effect.Effect<void, DbError | ExternalError | ParseError> =>
  Effect.gen(function* () {
    const target = yield* port.scanOf(params);
    if (!mayWriteResults(target.status)) return yield* warnDropped(params, target.status);
    const write = yield* port.write(params, target, results, mayWriteResults);
    if (!write.written) yield* warnDropped(params, write.status);
  });

export const recordScanTxSvc = (
  db: AppTxDbType,
  env: Pick<RecordScanEnv, "REPORTS" | "DATA_MASTER_KEY">,
  params: ScanParams,
  status: ScanState,
  error: string | null,
  usage: ScanUsage | null,
): Effect.Effect<void, DbError | ExternalError | ParseError> =>
  recordScanResultsSvc(neonScanResults(db, env), params, { status, error, usage });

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
