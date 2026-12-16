import { Hono } from "hono";
import { RUNNER_IDLE_WAIT_HEADER, RunnerClaimBodySchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { UnauthorizedError } from "#/lib/errors";
import { annotateAccount } from "#/lib/request-tracing";
import { runnerMailboxFor, runnerTokenOf } from "#/lib/runner-of";
import { zValidator } from "#/lib/zod-validator";
import { r2TextStore } from "#/modules/previous-map";
import { RUNNER_IDLE_WAIT_SECONDS } from "#/modules/runners/constants";
import { claimSvc } from "#/modules/runners/handlers";
import { claimJobDoc } from "#/modules/runners/openapi";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.post("/claim", claimJobDoc, zValidator("json", RunnerClaimBodySchema), async (c) => {
  const token = runnerTokenOf(c);
  const deps = c.get("deps");
  const claim = await runEffect(
    claimSvc({
      mailbox: await runnerMailboxFor(c),
      sources: c.req.valid("json").sources,
      scanId: c.req.valid("json").scanId,
      ownModel: c.req.valid("json").ownModel,
      identify: async () => {
        const identity = await deps.runnerIdentity(c, token);
        if (identity) annotateAccount(identity.accountId);
        return identity;
      },
      db: () => deps.runnerDb(c.env),
      previousMaps: r2TextStore(c.env.REPORTS),
      masterKey: c.env.DATA_MASTER_KEY,
    }),
  );
  if (!claim.known) throw new UnauthorizedError();
  if (claim.job === null) c.header(RUNNER_IDLE_WAIT_HEADER, String(RUNNER_IDLE_WAIT_SECONDS));
  return c.json({ data: claim.job, error: null });
});

export default app;
