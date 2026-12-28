import { Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { readScanFileEffect } from "#/modules/scan-store";
import { unsealerEffect, type Unsealer } from "#/modules/sealed-data";
import { log } from "#/lib/log";
import {
  SOURCE_PULL_SCANNED_OTHER_COMMIT_TEXT,
  SOURCE_PULL_STALLED_TEXT,
  SOURCE_STATUS_RECHECK_LIMITS,
  SOURCE_STATUS_TEXT_MAX,
} from "#/modules/source-app/constants";
import {
  changedLinesFileEffect,
  decidedFingerprintsEffect,
  newestPullScanEffect,
  pullOfScanEffect,
  pullScanIdsOfFindingEffect,
  pullScansOfRunnerEffect,
  scannedFindingsEffect,
} from "#/modules/source-app/queries";
import { ChangedLinesSchema } from "#/modules/source-app/schemas";
import type {
  PullOfScan,
  PullStatusStores,
  PullStatusVerdict,
  RecheckLimits,
  ScannedFinding,
  SourceAppGateway,
} from "#/modules/source-app/types";
import { introducedFindingsOf, pullStatusOf } from "#/modules/source-app/utils";
import { writePullCardSvc } from "./pull-card-svc";
import { recheckInTurnSvc } from "./recheck-in-turn-svc";

const SCANNED_OTHER_COMMIT: PullStatusVerdict = { state: "failure", text: SOURCE_PULL_SCANNED_OTHER_COMMIT_TEXT };

const STALLED: PullStatusVerdict = { state: "failure", text: SOURCE_PULL_STALLED_TEXT };

const changedLinesOf = (db: AppDbType, reports: R2Bucket, unsealer: Unsealer, accountId: string, scanId: string) =>
  Effect.gen(function* () {
    const file = yield* changedLinesFileEffect(db, accountId, scanId);
    if (file === null) return null;
    const stored = yield* readScanFileEffect(reports, file.r2Key);
    if (stored === null) return null;
    const body = yield* Effect.tryPromise({ try: () => unsealer.object(stored), catch: toExternalError });
    if (body === null) return null;
    const text = yield* Effect.tryPromise({ try: () => new Response(body).text(), catch: toExternalError });
    const parsed = yield* Effect.try({
      try: () => ChangedLinesSchema.safeParse(JSON.parse(text)),
      catch: toExternalError,
    });
    return parsed.success ? parsed.data : null;
  }).pipe(Effect.catchTag("ExternalError", () => Effect.succeed(null)));

export const introducedFindingsOfScanSvc = (
  db: AppDbType,
  stores: PullStatusStores,
  accountId: string,
  scanId: string,
): Effect.Effect<ScannedFinding[] | null, DbError | ExternalError> =>
  Effect.gen(function* () {
    const unsealer = yield* unsealerEffect(db, stores.masterKey, accountId);
    const diff = yield* changedLinesOf(db, stores.reports, unsealer, accountId, scanId);
    if (diff === null) return null;
    return introducedFindingsOf(diff, yield* scannedFindingsEffect(db, unsealer, accountId, scanId));
  });

const undecidedIntroducedOfScanSvc = (
  db: AppDbType,
  stores: PullStatusStores,
  accountId: string,
  scanId: string,
): Effect.Effect<ScannedFinding[] | null, DbError | ExternalError> =>
  Effect.gen(function* () {
    const introduced = yield* introducedFindingsOfScanSvc(db, stores, accountId, scanId);
    if (introduced === null) return null;
    const decided = yield* decidedFingerprintsEffect(db, accountId, scanId);
    return introduced.filter((finding) => !decided.has(finding.fingerprint));
  });

const judgePullSvc = (
  db: AppDbType,
  stores: PullStatusStores,
  accountId: string,
  scanId: string,
  pull: PullOfScan,
): Effect.Effect<PullStatusVerdict & { introduced: ScannedFinding[] | null }, DbError | ExternalError> =>
  Effect.gen(function* () {
    const readHead = pull.commitSha?.toLowerCase() === pull.headSha.toLowerCase();
    const introduced =
      pull.status === "succeeded" && readHead ? yield* undecidedIntroducedOfScanSvc(db, stores, accountId, scanId) : [];
    const verdict = pull.stalled
      ? STALLED
      : pull.status === "succeeded" && !readHead
        ? SCANNED_OTHER_COMMIT
        : pullStatusOf({ status: pull.status, partial: pull.partial, introduced });
    const complete = pull.status === "succeeded" && pull.partial === false && readHead;
    return { ...verdict, introduced: complete ? introduced : null };
  });

export const pullResultSvc = (
  db: AppDbType,
  stores: PullStatusStores,
  accountId: string,
  scanId: string,
  headSha: string,
): Effect.Effect<PullStatusVerdict | null, DbError> =>
  Effect.gen(function* () {
    const pull = yield* pullOfScanEffect(db, accountId, scanId);
    if (pull === null || pull.headSha.toLowerCase() !== headSha.toLowerCase()) return null;
    const { state, text } = yield* judgePullSvc(db, stores, accountId, scanId, pull);
    return { state, text };
  }).pipe(
    Effect.catchTag("ExternalError", (error) =>
      Effect.sync(() => {
        log.warn("source app: the pull request result was not read", { scanId, accountId, error });
        return null;
      }),
    ),
  );

export const syncPullStatusSvc = (
  db: AppDbType,
  gatewayOf: () => SourceAppGateway,
  stores: PullStatusStores,
  accountId: string,
  scanId: string,
): Effect.Effect<boolean, ExternalError | DbError> =>
  Effect.gen(function* () {
    const pull = yield* pullOfScanEffect(db, accountId, scanId);
    if (pull === null || !pull.newest) return false;
    const { state, text, introduced } = yield* judgePullSvc(db, stores, accountId, scanId, pull);
    yield* gatewayOf().setPullStatus({
      installId: pull.installId,
      repo: pull.repo,
      prNumber: pull.prNumber,
      sha: pull.headSha,
      state,
      text: text.slice(0, SOURCE_STATUS_TEXT_MAX),
    });
    yield* writePullCardSvc(
      gatewayOf(),
      { installId: pull.installId, repo: pull.repo, prNumber: pull.prNumber },
      { state, text, introduced, scanId },
    );
    return true;
  });

export const syncPullStatusLoggedSvc = (
  db: AppDbType,
  gatewayOf: () => SourceAppGateway,
  stores: PullStatusStores,
  accountId: string,
  scanId: string,
): Effect.Effect<void> =>
  syncPullStatusSvc(db, gatewayOf, stores, accountId, scanId).pipe(
    Effect.asVoid,
    Effect.catchTags({
      DbError: (error) =>
        Effect.sync(() => log.warn("source app: the pull request status was not synced", { scanId, accountId, error })),
      ExternalError: (error) =>
        Effect.sync(() => log.warn("source app: the pull request status was not synced", { scanId, accountId, error })),
    }),
  );

export const syncPullStatusesOfFindingSvc = (
  db: AppDbType,
  gatewayOf: () => SourceAppGateway,
  stores: PullStatusStores,
  accountId: string,
  repo: string,
  fingerprint: string,
): Effect.Effect<void, DbError> =>
  Effect.gen(function* () {
    const scanIds = yield* pullScanIdsOfFindingEffect(db, accountId, repo, fingerprint);
    yield* Effect.forEach(scanIds, (scanId) => syncPullStatusLoggedSvc(db, gatewayOf, stores, accountId, scanId), {
      discard: true,
    });
  });

export const pullScanIdsOfRunnerSvc = (
  db: AppDbType,
  accountId: string,
  runnerId: string,
): Effect.Effect<string[], DbError> =>
  pullScansOfRunnerEffect(db, accountId, runnerId).pipe(Effect.map((pulls) => pulls.map(({ scanId }) => scanId)));

export const syncPullStatusesOfScansSvc = (
  db: AppDbType,
  gatewayOf: () => SourceAppGateway,
  stores: PullStatusStores,
  accountId: string,
  scanIds: string[],
): Effect.Effect<void> =>
  Effect.forEach(scanIds, (scanId) => syncPullStatusLoggedSvc(db, gatewayOf, stores, accountId, scanId), {
    discard: true,
  });

export const recheckPullStatusesSvc = (
  db: AppDbType,
  gatewayOf: () => SourceAppGateway,
  stores: PullStatusStores,
  limits: RecheckLimits = SOURCE_STATUS_RECHECK_LIMITS,
): Effect.Effect<void, DbError> =>
  recheckInTurnSvc(db, "status", limits, (known) =>
    Effect.gen(function* () {
      const newest = yield* newestPullScanEffect(db, known);
      if (newest !== null) yield* syncPullStatusLoggedSvc(db, gatewayOf, stores, known.tenantId, newest.scanId);
    }),
  );
