import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { zValidator } from "#/lib/zod-validator";
import type { AppEnv } from "#/types/variables";
import { readScanFileSvc } from "#/modules/scans/handlers";
import { readScanFileDoc } from "#/modules/scans/openapi";
import { ScanFileParamSchema } from "#/modules/scans/schemas";
import { AccountHeaderSchema } from "#/schemas";
import { scanFileHeaders } from "#/modules/scans/utils";

const app = new Hono<AppEnv>();

app.get(
  "/:scanId/files/:file",
  readScanFileDoc,
  zValidator("header", AccountHeaderSchema),
  zValidator("param", ScanFileParamSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const { scanId, file } = c.req.valid("param");
    const deps = c.get("deps");
    const { body, contentType } = await deps.withTenant(c, accountId, (db) =>
      runEffect(readScanFileSvc(c.env.REPORTS, deps.scanRepo(c.env, db), accountId, scanId, file)),
    );
    return new Response(body, { headers: scanFileHeaders(file, contentType) });
  },
);

export default app;
