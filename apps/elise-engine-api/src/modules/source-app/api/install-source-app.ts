import { Hono } from "hono";
import { SourceAppInstallBodySchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { requirePower } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { installSourceAppSvc } from "#/modules/source-app/handlers";
import { installSourceAppDoc } from "#/modules/source-app/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.post(
  "/installs",
  installSourceAppDoc,
  requirePower("company:source_app:create"),
  zValidator("header", AccountHeaderSchema),
  zValidator("json", SourceAppInstallBodySchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const { code } = c.req.valid("json");
    const deps = c.get("deps");
    const data = await deps.withOwner(c, (db) =>
      runEffect(installSourceAppSvc(db, deps.sourceApp(c.env), accountId, code)),
    );
    return c.json({ data: { installId: data.installId }, error: null }, data.created ? 201 : 200);
  },
);

export default app;
