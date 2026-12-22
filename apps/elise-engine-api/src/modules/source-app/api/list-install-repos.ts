import { Hono } from "hono";
import { SourceInstallParamSchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { tenantEffectOf } from "#/lib/tenant-effect";
import { zValidator } from "#/lib/zod-validator";
import { requireAccountMember } from "#/modules/runners/lib";
import { listInstallReposSvc } from "#/modules/source-app/handlers";
import { listInstallReposDoc } from "#/modules/source-app/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.get(
  "/installs/:installId/included-repos",
  listInstallReposDoc,
  requireAccountMember,
  zValidator("header", AccountHeaderSchema),
  zValidator("param", SourceInstallParamSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const { installId } = c.req.valid("param");
    const gateway = c.get("deps").sourceApp(c.env);
    const data = await runEffect(
      tenantEffectOf(c, accountId)((db) => listInstallReposSvc(db, gateway, accountId, installId)),
    );
    return c.json({ data, error: null });
  },
);

export default app;
