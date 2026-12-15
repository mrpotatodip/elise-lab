import type { Context } from "hono";
import { callerUserId } from "#/lib/caller";
import type { AppEnv } from "#/types/variables";

export const mayReadCrossCheck = async (c: Context<AppEnv>, accountId: string): Promise<boolean> => {
  const userId = await callerUserId(c);
  if (!userId) return false;
  return c.get("deps").userHasPower(c, userId, accountId, "company:dashboard:read");
};
