import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { zValidator } from "#/lib/zod-validator";
import { creditSvc } from "#/modules/credit/handlers";
import { getCreditDoc } from "#/modules/credit/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.get("/", getCreditDoc, zValidator("header", AccountHeaderSchema), async (c) => {
  const { "x-account-id": accountId } = c.req.valid("header");
  const data = await c
    .get("deps")
    .withTenant(c, accountId, (db) => runEffect(creditSvc(db, c.env, accountId, new Date())));
  return c.json({ data, error: null });
});

export default app;
