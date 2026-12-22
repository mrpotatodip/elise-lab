import { Hono } from "hono";
import { SourceRepoCheckParamSchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { userIdOf } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { requireAccountMember } from "#/modules/runners/lib";
import { turnOffRepoCheckSvc } from "#/modules/source-app/handlers";
import { turnOffRepoCheckDoc } from "#/modules/source-app/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.delete(
  "/checks/:checkId",
  turnOffRepoCheckDoc,
  requireAccountMember,
  zValidator("header", AccountHeaderSchema),
  zValidator("param", SourceRepoCheckParamSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const { checkId } = c.req.valid("param");
    const userId = userIdOf(c);
    const deps = c.get("deps");
    const isAdmin = await deps.userHasPower(c, userId, accountId, "company:source_app:create");
    const data = await deps.withTenant(c, accountId, (db) =>
      runEffect(turnOffRepoCheckSvc(db, accountId, userId, isAdmin, checkId)),
    );
    return c.json({ data, error: null });
  },
);

export default app;
