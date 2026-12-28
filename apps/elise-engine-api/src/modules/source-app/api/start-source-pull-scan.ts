import { Hono } from "hono";
import { SourcePullParamSchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { runnerMailboxesOf } from "#/lib/runner-of";
import { tenantEffectOf } from "#/lib/tenant-effect";
import { requirePower, userIdOf } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { startSourcePullScanSvc } from "#/modules/source-app/handlers";
import { startSourcePullScanDoc } from "#/modules/source-app/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.post(
  "/pulls/:installId/:owner/:name/:prNumber/scan",
  startSourcePullScanDoc,
  requirePower("company:dashboard:read"),
  zValidator("header", AccountHeaderSchema),
  zValidator("param", SourcePullParamSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const { installId, owner, name, prNumber } = c.req.valid("param");
    const userId = userIdOf(c);
    const deps = c.get("deps");
    const gateway = deps.sourceApp(c.env);
    const key = { tenantId: accountId, installId, repo: `${owner}/${name}`, prNumber };
    const mailboxOf = runnerMailboxesOf(c);
    const tenant = tenantEffectOf(c, accountId);
    const data = await runEffect(
      startSourcePullScanSvc({ env: c.env, tenant, deps, gateway, mailboxOf, accountId, now: new Date() }, userId, key),
    );
    return c.json({ data, error: null });
  },
);

export default app;
