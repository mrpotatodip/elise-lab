import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { claimCrossCheckSvc } from "#/modules/cross-check/handlers";
import { claimCrossCheckDoc } from "#/modules/cross-check/openapi";
import { runnerOf } from "#/modules/runners/lib";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.post("/cross-checks/claim", claimCrossCheckDoc, async (c) => {
  const runner = await runnerOf(c);
  const data = await runEffect(
    claimCrossCheckSvc(c.get("deps").runnerDb(c.env), runner.runnerId, c.env.DATA_MASTER_KEY, new Date()),
  );
  return c.json({ data, error: null });
});

export default app;
