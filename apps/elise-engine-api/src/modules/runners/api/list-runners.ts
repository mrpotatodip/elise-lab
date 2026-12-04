import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { tenantEffectOf } from "#/lib/tenant-effect";
import { zValidator } from "#/lib/zod-validator";
import { listRunnersSvc } from "#/modules/runners/handlers";
import { requireAccountMember } from "#/modules/runners/lib";
import { listRunnersDoc } from "#/modules/runners/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.get("/", listRunnersDoc, requireAccountMember, zValidator("header", AccountHeaderSchema), async (c) => {
  const { "x-account-id": accountId } = c.req.valid("header");
  const mailboxOf = (tokenHash: string) => c.get("deps").runnerMailbox(c.env, tokenHash);
  const data = await runEffect(listRunnersSvc(tenantEffectOf(c, accountId), mailboxOf, accountId));
  return c.json({ data, error: null });
});

export default app;
