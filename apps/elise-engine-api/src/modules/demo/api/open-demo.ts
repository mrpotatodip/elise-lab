import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { requirePower } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { openDemoSvc } from "#/modules/demo/handlers";
import { openDemoDoc } from "#/modules/demo/openapi";
import { AccountHeaderSchema } from "#/modules/scans/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.post(
  "/demo",
  openDemoDoc,
  requirePower("company:dashboard:read"),
  zValidator("header", AccountHeaderSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) => runEffect(openDemoSvc(db, c.env.REPORTS, accountId, c.env.DATA_MASTER_KEY)));
    return c.json({ data, error: null });
  },
);

export default app;
