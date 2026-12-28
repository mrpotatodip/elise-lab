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
import { syncFindingPullStatusesSvc } from "#/modules/source-app";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const ACCEPT_RISK_POWER = "company:findings:accepted_risk:update";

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
    const accepting = body.status === "accepted_risk";
    const userId = accepting ? await assertPower(c, ACCEPT_RISK_POWER) : c.get("userId");
    const mayAcceptRisk =
      accepting || (userId !== undefined && (await deps.userHasPower(c, userId, accountId, ACCEPT_RISK_POWER)));
    const data = await deps.withTenant(c, accountId, (db) =>
      runEffect(
        setFindingTriageSvc(db, accountId, body, userId, c.env.DATA_MASTER_KEY, mayAcceptRisk).pipe(
          Effect.tap(() => syncFindingPullStatusesSvc(c.env, deps, db, accountId, body.repo, body.fingerprint)),
        ),
      ),
    );
    return c.json({ data, error: null });
  },
);

export default app;
