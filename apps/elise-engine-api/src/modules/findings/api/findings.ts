import { Effect } from "effect";
import { Hono } from "hono";
import { FindingTriageBodySchema, FindingsQuerySchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { mayReadCrossCheck } from "#/lib/may-read-cross-check";
import { zValidator } from "#/lib/zod-validator";
import { attachCrossChecksSvc } from "#/modules/cross-check";
import { listFindingsSvc, setFindingTriageSvc } from "#/modules/findings/handlers";
import { decisionMakerOf } from "#/modules/findings/lib";
import { listFindingsDoc, setFindingTriageDoc } from "#/modules/findings/openapi";
import { syncFindingPullStatusesSvc } from "#/modules/source-app";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.get(
  "/",
  listFindingsDoc,
  zValidator("header", AccountHeaderSchema),
  zValidator("query", FindingsQuerySchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const query = c.req.valid("query");
    const withCrossCheck = await mayReadCrossCheck(c, accountId);
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) =>
        runEffect(
          listFindingsSvc(db, accountId, query, c.env.DATA_MASTER_KEY).pipe(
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

app.put(
  "/triage",
  setFindingTriageDoc,
  zValidator("header", AccountHeaderSchema),
  zValidator("json", FindingTriageBodySchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const body = c.req.valid("json");
    const deps = c.get("deps");
    const by = await decisionMakerOf(c, accountId, body.status);
    const data = await deps.withTenant(c, accountId, (db) =>
      runEffect(
        setFindingTriageSvc(db, accountId, body, by, c.env.DATA_MASTER_KEY).pipe(
          Effect.tap(() => syncFindingPullStatusesSvc(c.env, deps, db, accountId, body.repo, body.fingerprint)),
        ),
      ),
    );
    return c.json({ data, error: null });
  },
);

export default app;
