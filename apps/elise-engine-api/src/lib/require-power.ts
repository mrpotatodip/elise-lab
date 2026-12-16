import type { AccessPower } from "@repo/contracts/elise";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { callerUserId } from "#/lib/caller";
import { ForbiddenError, UnauthorizedError, ValidationError } from "#/lib/errors";
import { annotateAccount } from "#/lib/request-tracing";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

export const signedInUserId = async (c: Context<AppEnv>): Promise<string> => {
  const userId = await callerUserId(c);
  if (!userId) throw new UnauthorizedError();
  return userId;
};

export const assertAccount = async (
  c: Context<AppEnv>,
  allows: (userId: string, accountId: string) => Promise<boolean>,
): Promise<string> => {
  const userId = await signedInUserId(c);

  const header = AccountHeaderSchema.safeParse({ "x-account-id": c.req.header("x-account-id") });
  if (!header.success) throw new ValidationError("x-account-id: must be the ID of one of your accounts");
  if (!(await allows(userId, header.data["x-account-id"]))) {
    throw new ForbiddenError("Your role in this account cannot do this");
  }
  annotateAccount(header.data["x-account-id"]);
  return userId;
};

export const assertPower = (c: Context<AppEnv>, power: AccessPower): Promise<string> =>
  assertAccount(c, (userId, accountId) => c.get("deps").userHasPower(c, userId, accountId, power));

export const requirePower = (power: AccessPower) =>
  createMiddleware<AppEnv>(async (c, next) => {
    c.set("userId", await assertPower(c, power));
    await next();
  });

export const userIdOf = (c: Context<AppEnv>): string => {
  const userId = c.get("userId");
  if (!userId) throw new UnauthorizedError();
  return userId;
};
