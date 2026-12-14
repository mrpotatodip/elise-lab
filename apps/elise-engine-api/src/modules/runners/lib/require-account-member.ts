import { createMiddleware } from "hono/factory";
import { callerUserId } from "#/lib/caller";
import { ForbiddenError, UnauthorizedError, ValidationError } from "#/lib/errors";
import { annotateAccount } from "#/lib/request-tracing";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

export const requireAccountMember = createMiddleware<AppEnv>(async (c, next) => {
  const deps = c.get("deps");
  const userId = await callerUserId(c);
  if (!userId) throw new UnauthorizedError();

  const header = AccountHeaderSchema.safeParse({ "x-account-id": c.req.header("x-account-id") });
  if (!header.success) throw new ValidationError("x-account-id: must be the ID of one of your accounts");
  if (!(await deps.userHasAccount(c, userId, header.data["x-account-id"]))) {
    throw new ForbiddenError("You have no role in this account");
  }
  c.set("userId", userId);
  annotateAccount(header.data["x-account-id"]);
  await next();
});
