import { Hono } from "hono";
import { PlanCheckoutBodySchema } from "@repo/contracts/elise";
import type { PoolDbType } from "#/lib/db-connection";
import { effectInCallback, runEffect } from "#/lib/effect-query";
import { requirePower, userIdOf } from "#/lib/require-power";
import { tenantEffectOf, type TenantEffect } from "#/lib/tenant-effect";
import { zValidator } from "#/lib/zod-validator";
import { checkoutPlanSvc } from "#/modules/plan/handlers";
import { createPlanCheckoutDoc } from "#/modules/plan/openapi";
import { AccountHeaderSchema } from "#/modules/scans/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.post(
  "/checkout",
  createPlanCheckoutDoc,
  requirePower("company:plan:manage"),
  zValidator("header", AccountHeaderSchema),
  zValidator("json", PlanCheckoutBodySchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const userId = userIdOf(c);
    const deps = c.get("deps");
    const { planKey, interval } = c.req.valid("json");
    const owner: TenantEffect<PoolDbType> = (run) => effectInCallback((callback) => deps.withOwner(c, callback), run);
    const data = await runEffect(
      checkoutPlanSvc(
        tenantEffectOf(c, accountId),
        owner,
        deps.stripe(c.env),
        c.env.DASHBOARD_URL,
        accountId,
        userId,
        planKey,
        interval,
        new Date(),
      ),
    );
    return c.json({ data, error: null });
  },
);

export default app;
