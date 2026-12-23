import { Effect } from "effect";
import { Hono } from "hono";
import { RunnerParamSchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { requirePower, userIdOf } from "#/lib/require-power";
import { runnerMailboxesOf } from "#/lib/runner-of";
import { tenantEffectOf } from "#/lib/tenant-effect";
import { zValidator } from "#/lib/zod-validator";
import { removeRunnerSvc } from "#/modules/runners/handlers";
import { notifyRunnerChange } from "#/modules/runners/lib";
import { removeRunnerDoc } from "#/modules/runners/openapi";
import { pullScanIdsOfRunnerLoggedSvc, syncScansPullStatusesSvc } from "#/modules/source-app";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.delete(
  "/:runnerId",
  removeRunnerDoc,
  requirePower("company:runners:delete"),
  zValidator("header", AccountHeaderSchema),
  zValidator("param", RunnerParamSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const { runnerId } = c.req.valid("param");
    const tenant = tenantEffectOf(c, accountId);
    const deps = c.get("deps");
    const data = await runEffect(
      Effect.gen(function* () {
        const pullScanIds = yield* tenant((db) => pullScanIdsOfRunnerLoggedSvc(c.env, db, accountId, runnerId));
        const removed = yield* removeRunnerSvc(tenant, runnerMailboxesOf(c), accountId, runnerId);
        yield* tenant((db) => syncScansPullStatusesSvc(c.env, deps, db, accountId, pullScanIds));
        return removed;
      }),
    );
    await notifyRunnerChange(c, {
      kind: "runner-removed",
      power: "company:runners:delete",
      accountId,
      runnerId,
      actorUserId: userIdOf(c),
    });
    return c.json({ data, error: null });
  },
);

export default app;
