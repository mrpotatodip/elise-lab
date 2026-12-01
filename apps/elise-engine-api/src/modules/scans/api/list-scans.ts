import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { zValidator } from "#/lib/zod-validator";
import type { AppEnv } from "#/types/variables";
import { listScansSvc } from "#/modules/scans/handlers";
import { listScansDoc } from "#/modules/scans/openapi";
import { ScanListQuerySchema } from "#/modules/scans/schemas";
import { AccountHeaderSchema } from "#/schemas";

const app = new Hono<AppEnv>();

app.get(
  "/",
  listScansDoc,
  zValidator("header", AccountHeaderSchema),
  zValidator("query", ScanListQuerySchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const query = c.req.valid("query");
    const deps = c.get("deps");
    const data = await deps.withTenant(c, accountId, (db) =>
      runEffect(listScansSvc(deps.scanRepo(c.env, db), accountId, query)),
    );
    return c.json({ data, error: null });
  },
);

export default app;
