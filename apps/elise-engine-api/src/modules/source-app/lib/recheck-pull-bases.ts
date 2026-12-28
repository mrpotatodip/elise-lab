import { withPool, withTenant } from "#/lib/db-connection";
import { effectInCallback, runEffect } from "#/lib/effect-query";
import { recheckPullBasesSvc } from "#/modules/source-app/handlers";
import type { AppDeps, Bindings } from "#/types/variables";

export const recheckPullBases = async (
  env: Bindings,
  deps: AppDeps,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<void> => {
  if (!env.SOURCE_APP_SECRET) return;
  const gateway = deps.sourceApp(env);
  await withPool(env.DATABASE_URL, waitUntil, (owner) =>
    runEffect(
      recheckPullBasesSvc(owner, (accountId) => ({
        env,
        deps,
        gateway,
        accountId,
        now: new Date(),
        mailboxOf: (tokenHash) => deps.runnerMailbox(env, tokenHash),
        tenant: (run) =>
          effectInCallback(
            (callback) => withTenant(env.HYPERDRIVE_TENANT.connectionString, waitUntil, accountId, callback),
            run,
          ),
      })),
    ),
  );
};
