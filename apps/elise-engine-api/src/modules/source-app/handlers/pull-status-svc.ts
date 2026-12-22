import { Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import type { DbError, ExternalError } from "#/lib/effect-query";
import { SOURCE_STATUS_TEXT_MAX } from "#/modules/source-app/constants";
import { pullOfScanEffect, scanSeveritiesEffect } from "#/modules/source-app/queries";
import type { SourceAppGateway } from "#/modules/source-app/types";
import { pullStatusOf } from "#/modules/source-app/utils";

export const syncPullStatusSvc = (
  db: AppDbType,
  gatewayOf: () => SourceAppGateway,
  accountId: string,
  scanId: string,
): Effect.Effect<boolean, ExternalError | DbError> =>
  Effect.gen(function* () {
    const pull = yield* pullOfScanEffect(db, accountId, scanId);
    if (pull === null || !pull.newest) return false;
    const severities = pull.status === "succeeded" ? yield* scanSeveritiesEffect(db, accountId, scanId) : [];
    const { state, text } = pullStatusOf({ status: pull.status, partial: pull.partial, severities });
    yield* gatewayOf().setPullStatus({
      installId: pull.installId,
      repo: pull.repo,
      prNumber: pull.prNumber,
      sha: pull.headSha,
      state,
      text: text.slice(0, SOURCE_STATUS_TEXT_MAX),
    });
    return true;
  });
