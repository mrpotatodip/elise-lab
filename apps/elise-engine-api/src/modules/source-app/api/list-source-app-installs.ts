import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { requirePower } from "#/lib/require-power";
import { tenantEffectOf } from "#/lib/tenant-effect";
import { zValidator } from "#/lib/zod-validator";
import { listSourceAppInstallsSvc } from "#/modules/source-app/handlers";
import { listSourceAppInstallsDoc } from "#/modules/source-app/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.get(
  "/installs",
  listSourceAppInstallsDoc,
  requirePower("company:dashboard:read"),
  zValidator("header", AccountHeaderSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const data = await runEffect(tenantEffectOf(c, accountId)((db) => listSourceAppInstallsSvc(db, accountId)));
    return c.json({ data, error: null });
  },
);

export default app;
