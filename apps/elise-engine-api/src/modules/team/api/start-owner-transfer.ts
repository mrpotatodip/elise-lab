import { Hono } from "hono";
import { StartOwnerTransferBodySchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { requirePower, userIdOf } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { startOwnerTransferSvc } from "#/modules/team/handlers";
import { startOwnerTransferDoc } from "#/modules/team/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.post(
  "/owner-transfer",
  startOwnerTransferDoc,
  requirePower("company:team:members:update"),
  zValidator("header", AccountHeaderSchema),
  zValidator("json", StartOwnerTransferBodySchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const body = c.req.valid("json");
    const userId = userIdOf(c);
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) => runEffect(startOwnerTransferSvc(db, accountId, userId, body)));
    return c.json({ data, error: null }, 201);
  },
);

export default app;
