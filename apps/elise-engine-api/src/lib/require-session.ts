import { createMiddleware } from "hono/factory";
import { callerUserId } from "#/lib/caller";
import { UnauthorizedError } from "#/lib/errors";
import type { AppEnv } from "#/types/variables";

export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  const userId = await callerUserId(c);
  if (!userId) throw new UnauthorizedError();
  c.set("userId", userId);
  await next();
});
