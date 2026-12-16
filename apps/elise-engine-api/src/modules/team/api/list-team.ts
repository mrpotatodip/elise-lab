import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { requirePower, userIdOf } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { AccountHeaderSchema } from "#/schemas";
import { listTeamSvc } from "#/modules/team/handlers";
import { listTeamDoc } from "#/modules/team/openapi";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.get(
  "/",
  listTeamDoc,
  requirePower("company:team:members:read"),
  zValidator("header", AccountHeaderSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const userId = userIdOf(c);
    const data = await c.get("deps").withTenant(c, accountId, (db) => runEffect(listTeamSvc(db, accountId, userId)));
    return c.json({ data, error: null });
  },
);

export default app;
