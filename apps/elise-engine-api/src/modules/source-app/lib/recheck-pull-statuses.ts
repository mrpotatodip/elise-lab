import { withPool } from "#/lib/db-connection";
import { runEffect } from "#/lib/effect-query";
import { recheckPullStatusesSvc } from "#/modules/source-app/handlers";
import { sourceAppGateway } from "./source-gateway";
import type { Bindings } from "#/types/variables";

export const recheckPullStatuses = async (
  env: Bindings,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<void> => {
  const secret = env.SOURCE_APP_SECRET;
  if (!secret) return;
  await withPool(env.DATABASE_URL, waitUntil, (db) =>
    runEffect(
      recheckPullStatusesSvc(db, () => sourceAppGateway(secret, env.DASHBOARD_URL), {
        reports: env.REPORTS,
        masterKey: env.DATA_MASTER_KEY,
      }),
    ),
  );
};
