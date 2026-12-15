import { createMiddleware } from "hono/factory";
import { ForbiddenError, ValidationError } from "#/lib/errors";
import { signedInUserId } from "#/lib/require-power";
import { annotateAccount } from "#/lib/request-tracing";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

export const requireAccountMember = createMiddleware<AppEnv>(async (c, next) => {
  const userId = await signedInUserId(c);
  const header = AccountHeaderSchema.safeParse({ "x-account-id": c.req.header("x-account-id") });
  if (!header.success) throw new ValidationError("x-account-id: must be the ID of one of your accounts");
  const accountId = header.data["x-account-id"];
  if (!(await c.get("deps").userHasAccount(c, userId, accountId))) {
    throw new ForbiddenError("Your role in this account cannot do this");
  }
  annotateAccount(accountId);
  c.set("userId", userId);
  await next();
});
