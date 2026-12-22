import { Effect } from "effect";
import { Hono } from "hono";
import { FindingTriageBodySchema, FindingsQuerySchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { mayReadCrossCheck } from "#/lib/may-read-cross-check";
import { assertPower } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { attachCrossChecksSvc } from "#/modules/cross-check";
import { listFindingsSvc, setFindingTriageSvc } from "#/modules/findings/handlers";
import { listFindingsDoc, setFindingTriageDoc } from "#/modules/findings/openapi";
import { syncPullStatusesOfFindingSvc } from "#/modules/source-app/handlers";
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
    const userId =
      body.status === "accepted_risk" ? await assertPower(c, "company:findings:accepted_risk:update") : c.get("userId");
    const deps = c.get("deps");
    const data = await deps.withTenant(c, accountId, (db) =>
      runEffect(
        setFindingTriageSvc(db, accountId, body, userId, c.env.DATA_MASTER_KEY).pipe(
          Effect.tap(() =>
            c.env.SOURCE_APP_SECRET
              ? syncPullStatusesOfFindingSvc(
                  db,
                  () => deps.sourceApp(c.env),
                  { reports: c.env.REPORTS, masterKey: c.env.DATA_MASTER_KEY },
                  accountId,
                  body.repo,
                  body.fingerprint,
                ).pipe(Effect.ignore)
              : Effect.void,
          ),
        ),
      ),
    );
    return c.json({ data, error: null });
  },
);

export default app;
