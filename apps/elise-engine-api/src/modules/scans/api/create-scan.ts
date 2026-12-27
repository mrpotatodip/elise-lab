import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { tenantEffectOf } from "#/lib/tenant-effect";
import { zValidator } from "#/lib/zod-validator";
import type { AppEnv } from "#/types/variables";
import { submitScanSvc } from "#/modules/scans/handlers";
import { createScanDoc } from "#/modules/scans/openapi";
import { scanStartOf } from "#/modules/scans/utils";
import { CreateScanBodySchema, ScanStartHeaderSchema } from "#/modules/scans/schemas";
import { START_HINT_HEADER } from "#/modules/scans/constants";

const app = new Hono<AppEnv>();

app.post(
  "/",
  createScanDoc,
  zValidator("header", ScanStartHeaderSchema),
  zValidator("json", CreateScanBodySchema),
  async (c) => {
    const { "x-account-id": accountId, [START_HINT_HEADER]: hint } = c.req.valid("header");
    const body = c.req.valid("json");
    const data = await runEffect(
      submitScanSvc(
        c.env,
        tenantEffectOf(c, accountId),
        c.get("deps"),
        accountId,
        body,
        c.get("userId"),
        scanStartOf(c.get("userId"), c.get("cliCaller")?.id, hint),
      ),
    );
    return c.json({ data, error: null }, 201);
  },
);

export default app;
