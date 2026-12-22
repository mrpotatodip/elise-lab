import { Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { readScanFileEffect } from "#/modules/scan-store";
import { unsealerEffect, type Unsealer } from "#/modules/sealed-data";
import { SOURCE_STATUS_TEXT_MAX } from "#/modules/source-app/constants";
import { changedLinesFileEffect, pullOfScanEffect, scannedFindingsEffect } from "#/modules/source-app/queries";
import type { SourceAppGateway } from "#/modules/source-app/types";
import { writePullCardSvc } from "./pull-card-svc";
import {
  ChangedLinesSchema,
  introducedFindingsOf,
  pullStatusOf,
  type ScannedFinding,
} from "#/modules/source-app/utils";

export type PullStatusStores = { reports: R2Bucket; masterKey: string | undefined };

const changedLinesOf = (db: AppDbType, reports: R2Bucket, unsealer: Unsealer, accountId: string, scanId: string) =>
  Effect.gen(function* () {
    const file = yield* changedLinesFileEffect(db, accountId, scanId);
    if (file === null) return null;
    const stored = yield* readScanFileEffect(reports, file.r2Key);
    if (stored === null) return null;
    const body = yield* Effect.tryPromise({ try: () => unsealer.object(stored), catch: toExternalError });
    if (body === null) return null;
    const text = yield* Effect.tryPromise({ try: () => new Response(body).text(), catch: toExternalError });
    const parsed = ChangedLinesSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  }).pipe(Effect.catchCause(() => Effect.succeed(null)));

export const introducedFindingsOfScanSvc = (
  db: AppDbType,
  stores: PullStatusStores,
  accountId: string,
  scanId: string,
): Effect.Effect<ScannedFinding[] | null, DbError> =>
  Effect.gen(function* () {
    const unsealer = yield* unsealerEffect(db, stores.masterKey, accountId);
    const diff = yield* changedLinesOf(db, stores.reports, unsealer, accountId, scanId);
    if (diff === null) return null;
    return introducedFindingsOf(diff, yield* scannedFindingsEffect(db, unsealer, accountId, scanId));
  });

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
    const introduced =
      pull.status === "succeeded" ? yield* introducedFindingsOfScanSvc(db, stores, accountId, scanId) : [];
    const { state, text } = pullStatusOf({ status: pull.status, partial: pull.partial, introduced });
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
      { state, text, introduced: pull.status === "succeeded" && pull.partial === false ? introduced : null, scanId },
    );
    return true;
  });
