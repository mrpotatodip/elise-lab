import { Effect } from "effect";
import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { runnerMailboxesOf } from "#/lib/runner-of";
import { zValidator } from "#/lib/zod-validator";
import type { AppEnv } from "#/types/variables";
import { jobTakenSvc } from "#/modules/runners/handlers";
import { settleScanSvc } from "#/modules/scan-settlement";
import { stopScanSvc } from "#/modules/scans/handlers";
import { syncPullStatusSvc } from "#/modules/source-app/handlers";
import { stopScanDoc } from "#/modules/scans/openapi";
import { AccountHeaderSchema, ScanIdParamSchema } from "#/schemas";

const app = new Hono<AppEnv>();

app.post(
  "/:scanId/stop",
  stopScanDoc,
  zValidator("header", AccountHeaderSchema),
  zValidator("param", ScanIdParamSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const { scanId } = c.req.valid("param");
    const deps = c.get("deps");
    const mailboxOf = runnerMailboxesOf(c);
    const data = await deps.withTenant(c, accountId, (db) =>
      runEffect(
        stopScanSvc(
          deps.scanRepo(c.env, db),
          accountId,
          scanId,
          new Date(),
          (id) => deps.teardownScan(c.env, id),
          (input) => settleScanSvc(db, { ...input, source: { by: "stop" } }),
          (tokenHash) => jobTakenSvc(mailboxOf(tokenHash), scanId),
        ).pipe(
          Effect.tap(() =>
            c.env.SOURCE_APP_SECRET
              ? syncPullStatusSvc(
                  db,
                  () => deps.sourceApp(c.env),
                  { reports: c.env.REPORTS, masterKey: c.env.DATA_MASTER_KEY },
                  accountId,
                  scanId,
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
