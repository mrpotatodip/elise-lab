import type { ScanUsage } from "@repo/contracts/elise";
import { poolConnect } from "#/lib/db-connection";
import { runEffect } from "#/lib/effect-query";
import type { ScanParams } from "#/schemas";
import { settleScanSvc } from "#/modules/scan-settlement";
import type { Bindings } from "#/types/variables";

export const settleScanCredit = async (
  env: Bindings,
  params: ScanParams,
  workflowStatus: "succeeded" | "failed",
  usage: ScanUsage | null,
): Promise<void> => {
  if (params.keySource === "account") return;
  const { db, close } = poolConnect(env.DATABASE_URL);
  try {
    await runEffect(
      settleScanSvc(db, {
        accountId: params.accountId,
        scanId: params.scanId,
        source: { by: "workflow", status: workflowStatus },
        usage,
      }),
    );
  } finally {
    await close();
  }
};
