import { Hono } from "hono";
import { SourceRepoCheckBodySchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { userIdOf } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { requireAccountMember } from "#/modules/runners/lib";
import { setRepoCheckSvc } from "#/modules/source-app/handlers";
import { setRepoCheckDoc } from "#/modules/source-app/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.put(
  "/checks",
  setRepoCheckDoc,
  requireAccountMember,
  zValidator("header", AccountHeaderSchema),
  zValidator("json", SourceRepoCheckBodySchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const body = c.req.valid("json");
    const userId = userIdOf(c);
    const deps = c.get("deps");
    const gateway = deps.sourceApp(c.env);
    const data = await deps.withTenant(c, accountId, (db) =>
      runEffect(
        setRepoCheckSvc(
          db,
          gateway,
          (runnerId, ownerUserId) => deps.connectedRunnerSources(db, accountId, runnerId, ownerUserId),
          accountId,
          userId,
          body,
        ),
      ),
    );
    return c.json({ data, error: null });
  },
);

export default app;
