import type { Context } from "hono";
import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { InternalServiceError, ValidationError } from "#/lib/errors";
import { runnerMailboxesOf } from "#/lib/runner-of";
import { tenantEffectOf } from "#/lib/tenant-effect";
import { SOURCE_APP_NOT_CONFIGURED_MESSAGE, SOURCE_WEBHOOK_ANSWER_MS } from "#/modules/source-app/constants";
import {
  handleInstallationEventSvc,
  handlePullRequestSvc,
  parseInstallationEventSvc,
  parsePullRequestEventSvc,
} from "#/modules/source-app/handlers";
import { sourceAppWebhookDoc } from "#/modules/source-app/openapi";
import { installTenantEffect } from "#/modules/source-app/queries";
import { answerWithin, sourceSignatureValid } from "#/modules/source-app/utils";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

const pullRequestEvent = async (c: Context<AppEnv>, rawBody: string) => {
  const event = await runEffect(parsePullRequestEventSvc(rawBody));
  if (!event) return { handled: false };
  const deps = c.get("deps");
  const owner = await deps.withOwner(c, (db) => runEffect(installTenantEffect(db, event.installation.id)));
  if (!owner || owner.uninstalledAt !== null) return { handled: false };
  const gateway = deps.sourceApp(c.env);
  return runEffect(
    handlePullRequestSvc({
      env: c.env,
      tenant: tenantEffectOf(c, owner.tenantId),
      deps,
      gateway,
      mailboxOf: runnerMailboxesOf(c),
      accountId: owner.tenantId,
      event,
      now: new Date(),
    }),
  );
};

app.post("/webhook", sourceAppWebhookDoc, async (c) => {
  const secret = c.env.SOURCE_APP_WEBHOOK_SECRET;
  if (!secret) throw new InternalServiceError(SOURCE_APP_NOT_CONFIGURED_MESSAGE);
  const rawBody = await c.req.text();
  if (!(await sourceSignatureValid(rawBody, c.req.header("x-source-signature-256"), secret))) {
    throw new ValidationError("The Source signature is not valid");
  }
  if (c.req.header("x-source-event") === "pull_request") {
    const data = await answerWithin(
      pullRequestEvent(c, rawBody),
      SOURCE_WEBHOOK_ANSWER_MS,
      { handled: true },
      (promise) => c.executionCtx.waitUntil(promise),
    );
    return c.json({ data, error: null });
  }
  const event = await runEffect(parseInstallationEventSvc(rawBody));
  if (c.req.header("x-source-event") !== "installation" || !event) {
    return c.json({ data: { handled: false }, error: null });
  }
  const data = await c.get("deps").withOwner(c, (db) => runEffect(handleInstallationEventSvc(db, event, new Date())));
  return c.json({ data, error: null });
});

export default app;
