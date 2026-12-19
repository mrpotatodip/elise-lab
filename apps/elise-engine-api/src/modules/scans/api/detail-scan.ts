import { Effect } from "effect";
import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { withCommitTotalsSvc } from "#/modules/repos";
import { zValidator } from "#/lib/zod-validator";
import type { AppEnv } from "#/types/variables";
import { detailScanSvc } from "#/modules/scans/handlers";
import { detailScanDoc } from "#/modules/scans/openapi";
import { AccountHeaderSchema, ScanIdParamSchema } from "#/schemas";

const app = new Hono<AppEnv>();

app.get(
  "/:scanId",
  detailScanDoc,
  zValidator("header", AccountHeaderSchema),
  zValidator("param", ScanIdParamSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const { scanId } = c.req.valid("param");
    const deps = c.get("deps");
    const data = await deps.withTenant(c, accountId, (db) =>
      runEffect(
        detailScanSvc(c.env, deps.scanRepo(c.env, db), accountId, scanId).pipe(
          Effect.flatMap((scan) => withCommitTotalsSvc(db, accountId, scan)),
        ),
      ),
    );
    return c.json({ data, error: null });
  },
);

export default app;
