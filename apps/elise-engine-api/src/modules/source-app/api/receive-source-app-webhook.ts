import { Hono } from "hono";
import { runEffect } from "#/lib/effect-query";
import { InternalServiceError, ValidationError } from "#/lib/errors";
import { SOURCE_APP_NOT_CONFIGURED_MESSAGE } from "#/modules/source-app/constants";
import { handleInstallationEventSvc, parseInstallationEventSvc } from "#/modules/source-app/handlers";
import { sourceAppWebhookDoc } from "#/modules/source-app/openapi";
import { sourceSignatureValid } from "#/modules/source-app/utils";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.post("/webhook", sourceAppWebhookDoc, async (c) => {
  const secret = c.env.SOURCE_APP_WEBHOOK_SECRET;
  if (!secret) throw new InternalServiceError(SOURCE_APP_NOT_CONFIGURED_MESSAGE);
  const rawBody = await c.req.text();
  if (!(await sourceSignatureValid(rawBody, c.req.header("x-source-signature-256"), secret))) {
    throw new ValidationError("The Source signature is not valid");
  }
  const event = await runEffect(parseInstallationEventSvc(rawBody));
  if (c.req.header("x-source-event") !== "installation" || !event) {
    return c.json({ data: { handled: false }, error: null });
  }
  const data = await c.get("deps").withOwner(c, (db) => runEffect(handleInstallationEventSvc(db, event, new Date())));
  return c.json({ data, error: null });
});

export default app;
