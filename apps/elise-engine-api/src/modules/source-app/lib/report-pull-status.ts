import { poolConnect } from "#/lib/db-connection";
import { runEffect } from "#/lib/effect-query";
import { syncPullStatusSvc } from "#/modules/source-app/handlers";
import { sourceAppGateway } from "./source-gateway";
import type { Bindings } from "#/types/variables";

export const reportPullStatus = async (
  env: Pick<Bindings, "DATABASE_URL" | "SOURCE_APP_SECRET" | "DASHBOARD_URL" | "REPORTS" | "DATA_MASTER_KEY">,
  accountId: string,
  scanId: string,
): Promise<void> => {
  const secret = env.SOURCE_APP_SECRET;
  if (!secret) return;
  const { db, close } = poolConnect(env.DATABASE_URL);
  try {
    await runEffect(
      syncPullStatusSvc(
        db,
        () => sourceAppGateway(secret, env.DASHBOARD_URL),
        { reports: env.REPORTS, masterKey: env.DATA_MASTER_KEY },
        accountId,
        scanId,
      ),
    );
  } finally {
    await close();
  }
};
