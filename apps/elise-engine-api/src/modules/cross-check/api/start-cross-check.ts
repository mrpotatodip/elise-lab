import { Hono } from "hono";
import { CrossCheckParamSchema, StartCrossCheckBodySchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { requirePower, userIdOf } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { startCrossCheckSvc } from "#/modules/cross-check/handlers";
import { startCrossCheckDoc } from "#/modules/cross-check/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.post(
  "/:projectId/cross-check",
  startCrossCheckDoc,
  requirePower("company:dashboard:read"),
  zValidator("header", AccountHeaderSchema),
  zValidator("param", CrossCheckParamSchema),
  zValidator("json", StartCrossCheckBodySchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const { projectId } = c.req.valid("param");
    const body = c.req.valid("json");
    const deps = c.get("deps");
    const data = await deps.withTenant(c, accountId, (db) =>
      runEffect(startCrossCheckSvc(c.env, db, deps, accountId, userIdOf(c), projectId, body, new Date())),
    );
    return c.json({ data, error: null }, 201);
  },
);

export default app;
