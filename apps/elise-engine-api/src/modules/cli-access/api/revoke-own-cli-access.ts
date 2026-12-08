import { Hono } from "hono";
import { callerUserId } from "#/lib/caller";
import { runEffect } from "#/lib/effect-query";
import { UnauthorizedError } from "#/lib/errors";
import { revokeCliAccessSvc } from "#/modules/cli-access/handlers";
import { revokeOwnCliAccessDoc } from "#/modules/cli-access/openapi";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.delete("/me", revokeOwnCliAccessDoc, async (c) => {
  const userId = await callerUserId(c);
  const own = c.get("cliCaller");
  if (!userId || !own) throw new UnauthorizedError();
  const data = await c
    .get("deps")
    .withTenant(c, own.accountId, (db) => runEffect(revokeCliAccessSvc(db, own.accountId, own.id, userId)));
  return c.json({ data, error: null });
});

export default app;
