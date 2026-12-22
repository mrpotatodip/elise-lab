import { createServerFn } from "@tanstack/react-start";
import { env } from "cloudflare:workers";
import { engineJson, jsonPost } from "#/lib/engine-client";
import { engineAuth, requireSession } from "#/modules/auth/server/session";
import { SourceAppInstalledSchema, SourceAppInstallBodySchema, SourceAppInstallsSchema } from "../schemas";

export const fetchSourceAppInstalls = createServerFn({ method: "GET" }).handler(async () =>
  engineJson(SourceAppInstallsSchema, "/source-app/installs", {}, await engineAuth()),
);

export const installSourceApp = createServerFn({ method: "POST" })
  .validator(SourceAppInstallBodySchema)
  .handler(async ({ data }) =>
    engineJson(SourceAppInstalledSchema, "/source-app/installs", jsonPost(JSON.stringify(data)), await engineAuth()),
  );

export const fetchSourceAppSlug = createServerFn({ method: "GET" }).handler(async (): Promise<string | null> => {
  await requireSession();
  return env.SOURCE_APP_SLUG || null;
});
