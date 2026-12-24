import { Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import type { DbError } from "#/lib/effect-query";
import { log } from "#/lib/log";
import type { PullStatusStores, PullSyncDeps, PullSyncEnv } from "#/modules/source-app/types";
import {
  pullScanIdsOfRunnerSvc,
  syncPullStatusesOfFindingSvc,
  syncPullStatusesOfScansSvc,
  syncPullStatusLoggedSvc,
} from "./pull-status-svc";

const logLookupFailure = (accountId: string, error: DbError): Effect.Effect<void> =>
  Effect.sync(() => log.warn("source app: the pull requests to sync were not found", { accountId, error }));

export const storesOf = (env: PullSyncEnv): PullStatusStores => ({
  reports: env.REPORTS,
  masterKey: env.DATA_MASTER_KEY,
});

export const syncScanPullStatusSvc = (
  env: PullSyncEnv,
  deps: PullSyncDeps,
  db: AppDbType,
  accountId: string,
  scanId: string,
): Effect.Effect<void> =>
  env.SOURCE_APP_SECRET
    ? syncPullStatusLoggedSvc(db, () => deps.sourceApp(env), storesOf(env), accountId, scanId)
    : Effect.void;

export const syncFindingPullStatusesSvc = (
  env: PullSyncEnv,
  deps: PullSyncDeps,
  db: AppDbType,
  accountId: string,
  repo: string,
  fingerprint: string,
): Effect.Effect<void> =>
  env.SOURCE_APP_SECRET
    ? syncPullStatusesOfFindingSvc(db, () => deps.sourceApp(env), storesOf(env), accountId, repo, fingerprint).pipe(
        Effect.catchTag("DbError", (error) => logLookupFailure(accountId, error)),
      )
    : Effect.void;

export const pullScanIdsOfRunnerLoggedSvc = (
  env: PullSyncEnv,
  db: AppDbType,
  accountId: string,
  runnerId: string,
): Effect.Effect<string[]> =>
  env.SOURCE_APP_SECRET
    ? pullScanIdsOfRunnerSvc(db, accountId, runnerId).pipe(
        Effect.catchTag("DbError", (error) => logLookupFailure(accountId, error).pipe(Effect.as([]))),
      )
    : Effect.succeed([]);

export const syncScansPullStatusesSvc = (
  env: PullSyncEnv,
  deps: PullSyncDeps,
  db: AppDbType,
  accountId: string,
  scanIds: string[],
): Effect.Effect<void> =>
  env.SOURCE_APP_SECRET && scanIds.length > 0
    ? syncPullStatusesOfScansSvc(db, () => deps.sourceApp(env), storesOf(env), accountId, scanIds)
    : Effect.void;
