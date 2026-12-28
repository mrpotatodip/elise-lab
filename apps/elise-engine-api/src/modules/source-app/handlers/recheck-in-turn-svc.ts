import { Cause, Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import type { DbError } from "#/lib/effect-query";
import { log } from "#/lib/log";
import { SOURCE_RECHECK_AT_ONCE } from "#/modules/source-app/constants";
import { markPullCheckedEffect, pullsInTurnEffect } from "#/modules/source-app/queries";
import type { OpenPull, PullRecheck, RecheckLimits } from "#/modules/source-app/types";

export const recheckInTurnSvc = <E>(
  owner: AppDbType,
  recheck: PullRecheck,
  limits: RecheckLimits,
  check: (pull: OpenPull) => Effect.Effect<void, E>,
): Effect.Effect<void, DbError> =>
  Effect.gen(function* () {
    const stopAt = Date.now() + limits.startWithinMs;
    const pulls = yield* pullsInTurnEffect(owner, recheck, limits.pulls);
    yield* Effect.forEach(
      pulls,
      (pull) =>
        Effect.suspend(() =>
          Date.now() >= stopAt
            ? Effect.void
            : markPullCheckedEffect(owner, pull, recheck, new Date()).pipe(Effect.andThen(check(pull))),
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() =>
              log[Cause.hasDies(cause) ? "error" : "warn"]("source app: a pull request was not rechecked", {
                accountId: pull.tenantId,
                cause: Cause.pretty(cause),
              }),
            ),
          ),
        ),
      { concurrency: SOURCE_RECHECK_AT_ONCE, discard: true },
    );
  });
