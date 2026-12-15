import { Hono } from "hono";
import { CrossCheckParamSchema, SaveCrossCheckResultBodySchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { zValidator } from "#/lib/zod-validator";
import { saveCrossCheckResultSvc } from "#/modules/cross-check/handlers";
import { saveCrossCheckResultDoc } from "#/modules/cross-check/openapi";
import { runnerOf } from "#/modules/runners/lib";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.post(
  "/cross-checks/:projectId/result",
  saveCrossCheckResultDoc,
  zValidator("param", CrossCheckParamSchema),
  zValidator("json", SaveCrossCheckResultBodySchema),
  async (c) => {
    const runner = await runnerOf(c);
    const { projectId } = c.req.valid("param");
    const body = c.req.valid("json");
    const data = await c
      .get("deps")
      .withTenant(c, runner.accountId, (db) =>
        runEffect(saveCrossCheckResultSvc(db, runner, projectId, body, c.env.DATA_MASTER_KEY, new Date())),
      );
    return c.json({ data, error: null });
  },
);

export default app;
