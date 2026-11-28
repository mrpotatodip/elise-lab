import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { requirePower } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { skipDemoPromptSvc } from "#/modules/demo/handlers";
import { skipDemoPromptDoc } from "#/modules/demo/openapi";
import { AccountHeaderSchema } from "#/modules/scans/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.put(
  "/demo/prompt",
  skipDemoPromptDoc,
  requirePower("company:runners:create"),
  zValidator("header", AccountHeaderSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const data = await c.get("deps").withTenant(c, accountId, (db) => runEffect(skipDemoPromptSvc(db, accountId)));
    return c.json({ data, error: null });
  },
);

export default app;
