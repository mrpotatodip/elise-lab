import { createMiddleware } from "hono/factory";
import { assertAccount } from "#/lib/require-power";
import type { AppEnv } from "#/types/variables";

export const requireAccountMember = createMiddleware<AppEnv>(async (c, next) => {
  c.set("userId", await assertAccount(c, (userId, accountId) => c.get("deps").userHasAccount(c, userId, accountId)));
  await next();
});
