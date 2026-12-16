import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { userIdOf } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { readOwnerTransferSvc } from "#/modules/team/handlers";
import { requireAccountMember } from "#/modules/team/lib";
import { readOwnerTransferDoc } from "#/modules/team/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.get(
  "/owner-transfer",
  readOwnerTransferDoc,
  requireAccountMember,
  zValidator("header", AccountHeaderSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const userId = userIdOf(c);
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) => runEffect(readOwnerTransferSvc(db, accountId, userId)));
    return c.json({ data, error: null });
  },
);

export default app;
