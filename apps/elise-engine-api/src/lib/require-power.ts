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

export const assertPower = async (c: Context<AppEnv>, power: AccessPower): Promise<string> => {
  const deps = c.get("deps");
  const userId = await signedInUserId(c);

  const header = AccountHeaderSchema.safeParse({ "x-account-id": c.req.header("x-account-id") });
  if (!header.success) throw new ValidationError("x-account-id: must be the ID of one of your accounts");
  if (!(await deps.userHasPower(c, userId, header.data["x-account-id"], power))) {
    throw new ForbiddenError("Your role in this account cannot do this");
  }
  annotateAccount(header.data["x-account-id"]);
  return userId;
};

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
