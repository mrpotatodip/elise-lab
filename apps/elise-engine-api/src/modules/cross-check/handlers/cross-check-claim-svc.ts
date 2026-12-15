import { Effect } from "effect";
import { CrossCheckJobSchema, type CrossCheckJob } from "@repo/contracts/elise";
import type { DbConnectType } from "#/lib/db-connection";
import { toExternalError, toParseError, type DbError, type ExternalError, type ParseError } from "#/lib/effect-query";
import { CROSS_CHECK_JOB_UNREADABLE } from "#/modules/cross-check/constants";
import { claimCrossCheckJobEffect, failCrossCheckJobEffect } from "#/modules/cross-check/queries";
import { unsealerEffect } from "#/modules/sealed-data";

export const claimCrossCheckSvc = (
  db: DbConnectType,
  runnerId: string,
  masterKey: string | undefined,
  now: Date,
): Effect.Effect<CrossCheckJob | null, DbError | ExternalError | ParseError> =>
  Effect.gen(function* () {
    const row = yield* claimCrossCheckJobEffect(db, runnerId, now);
    if (row === null) return null;
    const unsealer = yield* unsealerEffect(db, masterKey, row.tenantId);
    const text = yield* Effect.tryPromise({ try: () => unsealer.text(row.payloadJson), catch: toExternalError });
    const parsed = yield* Effect.try({
      try: () => CrossCheckJobSchema.parse(JSON.parse(text)),
      catch: toParseError,
    }).pipe(Effect.tapError(() => failCrossCheckJobEffect(db, row.id, CROSS_CHECK_JOB_UNREADABLE, now)));
    return parsed;
  });
