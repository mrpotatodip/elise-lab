import { Hono } from "hono";
import { FREE_ADMIN_POWER, FreePickBodySchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { requirePower } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { saveFreePickEffect } from "#/modules/billing";
import { saveFreeSelectionDoc } from "#/modules/plan/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.put(
  "/free-selection",
  saveFreeSelectionDoc,
  requirePower(FREE_ADMIN_POWER),
  zValidator("header", AccountHeaderSchema),
  zValidator("json", FreePickBodySchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const pick = c.req.valid("json");
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) => runEffect(saveFreePickEffect(db, accountId, pick)));
    return c.json({ data, error: null });
  },
);

export default app;
