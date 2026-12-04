import { Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { BILLING_FREE_ALERT_ACCOUNTS } from "#/modules/billing/constants";
import {
  claimFreeAlertEffect,
  finishedAccountsEffect,
  freeAlertSentAtEffect,
  releaseFreeAlertEffect,
} from "#/modules/billing/queries";
import { isOnFree } from "#/modules/billing/utils";
import type { QueuedEmail } from "#/modules/email";
import type { Bindings } from "#/types/variables";

export const freeAlertSvc = (
  db: AppDbType,
  env: Pick<Bindings, "FREE_PLAN" | "OPERATOR_EMAIL" | "DASHBOARD_URL">,
  enqueue: (mail: QueuedEmail) => Promise<void>,
  now: Date,
): Effect.Effect<void, DbError | ExternalError> =>
  Effect.gen(function* () {
    const to = env.OPERATOR_EMAIL;
    if (!to || (yield* freeAlertSentAtEffect(db)) !== null) return;
    const finished = yield* finishedAccountsEffect(db);
    const free = finished.filter(({ status }) => isOnFree(env, status === null ? null : { status }));
    if (free.length < BILLING_FREE_ALERT_ACCOUNTS || !(yield* claimFreeAlertEffect(db, now))) return;
    yield* Effect.tryPromise({
      try: () => enqueue({ kind: "free-accounts-alert", to, accounts: free.length, link: env.DASHBOARD_URL }),
      catch: toExternalError,
    }).pipe(Effect.tapError(() => releaseFreeAlertEffect(db)));
  });
