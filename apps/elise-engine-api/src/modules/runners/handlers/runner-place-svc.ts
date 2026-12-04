import { Effect } from "effect";
import { FREE_LIMIT_CODES, FREE_RUNNERS_MAX } from "@repo/contracts/elise";
import type { AppDbType, TenantDbType } from "#/lib/db-connection";
import { Conflict, type DbError } from "#/lib/effect-query";
import { holdFreePlacesEffect, type FreeSwitch } from "#/modules/billing";
import { RUNNER_FREE_LIMIT } from "#/modules/runners/constants";
import { takenRunnerPlacesEffect } from "#/modules/runners/queries";

export const requireRunnerPlaceEffect = (
  env: FreeSwitch,
  db: AppDbType & Pick<TenantDbType, "execute">,
  accountId: string,
): Effect.Effect<void, Conflict | DbError> =>
  Effect.gen(function* () {
    if (!(yield* holdFreePlacesEffect(db, env, accountId))) return;
    if ((yield* takenRunnerPlacesEffect(db, accountId, new Date())) >= FREE_RUNNERS_MAX)
      return yield* new Conflict({ message: RUNNER_FREE_LIMIT, code: FREE_LIMIT_CODES.runner });
  });
