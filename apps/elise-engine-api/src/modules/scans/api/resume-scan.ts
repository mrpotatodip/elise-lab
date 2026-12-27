import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { tenantEffectOf } from "#/lib/tenant-effect";
import { zValidator } from "#/lib/zod-validator";
import type { AppEnv } from "#/types/variables";
import { submitResumeSvc } from "#/modules/scans/handlers";
import { resumeScanDoc } from "#/modules/scans/openapi";
import { START_HINT_HEADER } from "#/modules/scans/constants";
import { ScanStartHeaderSchema } from "#/modules/scans/schemas";
import { scanStartOf } from "#/modules/scans/utils";
import { ScanIdParamSchema } from "#/schemas";

const app = new Hono<AppEnv>();

app.post(
  "/:scanId/resume",
  resumeScanDoc,
  zValidator("header", ScanStartHeaderSchema),
  zValidator("param", ScanIdParamSchema),
  async (c) => {
    const { "x-account-id": accountId, [START_HINT_HEADER]: hint } = c.req.valid("header");
    const { scanId } = c.req.valid("param");
    const data = await runEffect(
      submitResumeSvc(
        c.env,
        tenantEffectOf(c, accountId),
        c.get("deps"),
        accountId,
        scanId,
        c.get("userId"),
        scanStartOf(c.get("userId"), c.get("cliCaller")?.id, hint),
      ),
    );
    return c.json({ data, error: null }, 201);
  },
);

export default app;
