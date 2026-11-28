import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { requirePower } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { getDemoPromptDoc, skipDemoPromptDoc } from "#/modules/demo/openapi";
import { answerDemoPromptEffect, demoPromptAnsweredEffect } from "#/modules/demo/queries";
import { AccountHeaderSchema } from "#/modules/scans/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.get(
  "/demo/prompt",
  getDemoPromptDoc,
  requirePower("company:dashboard:read"),
  zValidator("header", AccountHeaderSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const answered = await c
      .get("deps")
      .withTenant(c, accountId, (db) => runEffect(demoPromptAnsweredEffect(db, accountId)));
    return c.json({ data: { answered }, error: null });
  },
);

app.put(
  "/demo/prompt",
  skipDemoPromptDoc,
  requirePower("company:runners:create"),
  zValidator("header", AccountHeaderSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    await c.get("deps").withTenant(c, accountId, (db) => runEffect(answerDemoPromptEffect(db, accountId)));
    return c.json({ data: { answered: true }, error: null });
  },
);

export default app;
