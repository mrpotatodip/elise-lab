import { FREE_ADMIN_POWER } from "@repo/contracts/elise";
import { Effect } from "effect";
import type { Context } from "hono";
import { toExternalError, type ExternalError } from "#/lib/effect-query";
import type { AppEnv } from "#/types/variables";

export const scanStarterIsAdmin = (
  c: Context<AppEnv>,
  accountId: string,
): Effect.Effect<boolean, ExternalError> | undefined => {
  const userId = c.get("userId");
  if (userId === undefined) return undefined;
  return Effect.tryPromise({
    try: () => c.get("deps").userHasPower(c, userId, accountId, FREE_ADMIN_POWER),
    catch: toExternalError,
  });
};
