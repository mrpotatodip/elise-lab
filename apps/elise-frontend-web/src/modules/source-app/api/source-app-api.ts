import { createServerFn } from "@tanstack/react-start";
import { env } from "cloudflare:workers";
import { engineJson, jsonPost } from "#/lib/engine-client";
import { engineAuth, requireSession } from "#/modules/auth/server/session";
import {
  SourceAppInstalledSchema,
  SourceAppInstallBodySchema,
  SourceAppInstallsSchema,
  SourceInstallParamSchema,
  SourceInstallReposSchema,
  SourcePullScanStartedSchema,
  SourcePullSchema,
  SourcePullSearchSchema,
  SourceRepoCheckBodySchema,
  SourceRepoCheckParamSchema,
  SourceRepoCheckSchema,
  type SourcePullSearch,
} from "../schemas";

export const fetchSourceInstallRepos = createServerFn({ method: "GET" })
  .validator(SourceInstallParamSchema)
  .handler(async ({ data }) =>
    engineJson(
      SourceInstallReposSchema,
      `/source-app/installs/${encodeURIComponent(data.installId)}/included-repos`,
      {},
      await engineAuth(),
    ),
  );

export const setSourceRepoCheck = createServerFn({ method: "POST" })
  .validator(SourceRepoCheckBodySchema)
  .handler(async ({ data }) =>
    engineJson(
      SourceRepoCheckSchema,
      "/source-app/checks",
      { ...jsonPost(JSON.stringify(data)), method: "PUT" },
      await engineAuth(),
    ),
  );

export const turnOffSourceRepoCheck = createServerFn({ method: "POST" })
  .validator(SourceRepoCheckParamSchema)
  .handler(async ({ data }) =>
    engineJson(
      SourceRepoCheckSchema,
      `/source-app/checks/${encodeURIComponent(data.checkId)}`,
      { method: "DELETE" },
      await engineAuth(),
    ),
  );

const pullPath = ({ install, repo, pr }: SourcePullSearch) =>
  `/source-app/pulls/${encodeURIComponent(install)}/${repo.split("/").map(encodeURIComponent).join("/")}/${pr}`;

export const fetchSourcePull = createServerFn({ method: "GET" })
  .validator(SourcePullSearchSchema)
  .handler(async ({ data }) => engineJson(SourcePullSchema, pullPath(data), {}, await engineAuth()));

export const startSourcePullScan = createServerFn({ method: "POST" })
  .validator(SourcePullSearchSchema)
  .handler(async ({ data }) =>
    engineJson(SourcePullScanStartedSchema, `${pullPath(data)}/scan`, { method: "POST" }, await engineAuth()),
  );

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
