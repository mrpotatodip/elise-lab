import { Effect } from "effect";
import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { mayReadCrossCheck } from "#/lib/may-read-cross-check";
import { zValidator } from "#/lib/zod-validator";
import { attachCrossCheckRunsSvc } from "#/modules/cross-check";
import { listProjectsSvc } from "#/modules/projects/handlers";
import { listProjectsDoc } from "#/modules/projects/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.get("/", listProjectsDoc, zValidator("header", AccountHeaderSchema), async (c) => {
  const { "x-account-id": accountId } = c.req.valid("header");
  const withCrossCheck = await mayReadCrossCheck(c, accountId);
  const data = await c
    .get("deps")
    .withTenant(c, accountId, (db) =>
      runEffect(
        listProjectsSvc(db, accountId).pipe(
          Effect.flatMap((projects) =>
            withCrossCheck
              ? attachCrossCheckRunsSvc(db, accountId, projects, c.env.DATA_MASTER_KEY)
              : Effect.succeed(projects),
          ),
        ),
      ),
    );
  return c.json({ data, error: null });
});

export default app;
