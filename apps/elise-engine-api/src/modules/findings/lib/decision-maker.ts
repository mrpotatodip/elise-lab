import type { FindingTriageBody } from "@repo/contracts/elise";
import type { Context } from "hono";
import { assertPower } from "#/lib/require-power";
import { FINDINGS_ACCEPT_RISK_POWER } from "#/modules/findings/constants";
import type { DecisionMaker } from "#/modules/findings/types";
import type { AppEnv } from "#/types/variables";

export const decisionMakerOf = async (
  c: Context<AppEnv>,
  accountId: string,
  status: FindingTriageBody["status"],
): Promise<DecisionMaker> => {
  if (status === "accepted_risk")
    return { userId: await assertPower(c, FINDINGS_ACCEPT_RISK_POWER), mayAcceptRisk: true };
  const userId = c.get("userId");
  const mayAcceptRisk =
    userId !== undefined && (await c.get("deps").userHasPower(c, userId, accountId, FINDINGS_ACCEPT_RISK_POWER));
  return { userId, mayAcceptRisk };
};
