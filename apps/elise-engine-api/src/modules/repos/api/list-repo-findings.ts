import { Effect } from "effect";
import { Hono } from "hono";
import { RepoFindingsQuerySchema, RepoParamSchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { mayReadCrossCheck } from "#/lib/may-read-cross-check";
import { zValidator } from "#/lib/zod-validator";
import { attachCrossChecksSvc } from "#/modules/cross-check";
import { listRepoFindingsSvc } from "#/modules/repos/handlers";
import { listRepoFindingsDoc } from "#/modules/repos/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.get(
  "/:repoId/findings",
  listRepoFindingsDoc,
  zValidator("header", AccountHeaderSchema),
  zValidator("param", RepoParamSchema),
  zValidator("query", RepoFindingsQuerySchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const { repoId } = c.req.valid("param");
    const query = c.req.valid("query");
    const withCrossCheck = await mayReadCrossCheck(c, accountId);
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) =>
        runEffect(
          listRepoFindingsSvc(db, accountId, repoId, query, c.env.DATA_MASTER_KEY).pipe(
            Effect.flatMap((page) =>
              withCrossCheck
                ? attachCrossChecksSvc(db, accountId, page.findings, c.env.DATA_MASTER_KEY).pipe(
                    Effect.map((findings) => ({ ...page, findings })),
                  )
                : Effect.succeed(page),
            ),
          ),
        ),
      );
    return c.json({ data, error: null });
  },
);

export default app;
