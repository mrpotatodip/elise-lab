import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { requirePower, userIdOf } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { cancelOwnerTransferSvc } from "#/modules/team/handlers";
import { cancelOwnerTransferDoc } from "#/modules/team/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.delete(
  "/owner-transfer",
  cancelOwnerTransferDoc,
  requirePower("company:team:members:update"),
  zValidator("header", AccountHeaderSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const userId = userIdOf(c);
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) => runEffect(cancelOwnerTransferSvc(db, accountId, userId)));
    return c.json({ data, error: null });
  },
);

export default app;
