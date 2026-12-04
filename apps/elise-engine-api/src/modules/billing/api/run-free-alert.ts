import { withPool } from "#/lib/db-connection";
import { runEffect } from "#/lib/effect-query";
import { freeAlertSvc } from "#/modules/billing/handlers";
import { enqueueEmail } from "#/modules/email";
import type { Bindings } from "#/types/variables";

export const runFreeAlert = (env: Bindings, waitUntil: (promise: Promise<unknown>) => void): Promise<void> =>
  withPool(env.DATABASE_URL, waitUntil, (db) =>
    runEffect(freeAlertSvc(db, env, (mail) => enqueueEmail(env, mail), new Date())),
  );
