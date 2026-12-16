import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { requirePower, userIdOf } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { getPlanDoc } from "#/modules/plan/openapi";
import { planDetailsEffect } from "#/modules/plan/queries";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.get("/", getPlanDoc, requirePower("company:plan:read"), zValidator("header", AccountHeaderSchema), async (c) => {
  const { "x-account-id": accountId } = c.req.valid("header");
  const userId = userIdOf(c);
  const data = await c
    .get("deps")
    .withTenant(c, accountId, (db) => runEffect(planDetailsEffect(db, accountId, new Date(), c.env, userId)));
  return c.json({ data, error: null });
});

export default app;
