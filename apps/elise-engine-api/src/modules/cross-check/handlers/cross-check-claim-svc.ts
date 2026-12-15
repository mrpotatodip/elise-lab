import { Effect } from "effect";
import { CrossCheckJobSchema, type CrossCheckJob } from "@repo/contracts/elise";
import type { DbConnectType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { claimCrossCheckJobEffect, finishCrossCheckJobsEffect } from "#/modules/cross-check/queries";
import { unsealerEffect } from "#/modules/sealed-data";

export const claimCrossCheckSvc = (
  db: DbConnectType,
  runnerId: string,
  masterKey: string | undefined,
  now: Date,
): Effect.Effect<CrossCheckJob | null, DbError | ExternalError> =>
  Effect.gen(function* () {
    const row = yield* claimCrossCheckJobEffect(db, runnerId, now);
    if (row === null) return null;
    const unsealer = yield* unsealerEffect(db, masterKey, row.tenantId);
    const text = yield* Effect.tryPromise({ try: () => unsealer.text(row.payloadJson), catch: toExternalError });
    const parsed = CrossCheckJobSchema.safeParse(JSON.parse(text));
    if (parsed.success) return parsed.data;
    yield* finishCrossCheckJobsEffect(db, row.tenantId, runnerId, row.projectId, "failed", now);
    return yield* Effect.fail(toExternalError(parsed.error));
  });
