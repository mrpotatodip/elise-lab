import type { AccessPower } from "@repo/contracts/elise";
import { createMiddleware } from "hono/factory";
import { callerUserId } from "#/lib/caller";
import { ForbiddenError, UnauthorizedError, ValidationError } from "#/lib/errors";
import { annotateAccount } from "#/lib/request-tracing";
import { hasServiceToken } from "#/lib/require-service-token";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const SUMMARY_READS = [/^\/repos\/?$/, /^\/repos\/[^/]+\/findings\/?$/] as const;

const powerFor = (method: string, path: string): AccessPower =>
  method === "GET" && SUMMARY_READS.some((pattern) => pattern.test(path))
    ? "company:summary:read"
    : "company:dashboard:read";

export const requireScanAccess = createMiddleware<AppEnv>(async (c, next) => {
  if (await hasServiceToken(c)) {
    const vouched = AccountHeaderSchema.safeParse({ "x-account-id": c.req.header("x-account-id") });
    if (vouched.success) annotateAccount(vouched.data["x-account-id"]);
    return next();
  }

  const deps = c.get("deps");
  const userId = await callerUserId(c);
  if (!userId) throw new UnauthorizedError();

  const header = AccountHeaderSchema.safeParse({ "x-account-id": c.req.header("x-account-id") });
  if (!header.success) throw new ValidationError("x-account-id: must be the ID of one of your accounts");
  if (!(await deps.userHasAccount(c, userId, header.data["x-account-id"]))) {
    throw new ForbiddenError("You have no role in this account");
  }
  if (!(await deps.userHasPower(c, userId, header.data["x-account-id"], powerFor(c.req.method, c.req.path)))) {
    throw new ForbiddenError("Your role in this account cannot open this");
  }
  c.set("userId", userId);
  annotateAccount(header.data["x-account-id"]);
  await next();
});
