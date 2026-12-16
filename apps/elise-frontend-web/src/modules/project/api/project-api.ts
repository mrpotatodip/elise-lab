import { createServerFn } from "@tanstack/react-start";
import { engineJson, jsonPost } from "#/lib/engine-client";
import { engineAuth } from "#/modules/auth/server/session";
import {
  CreateProjectInputSchema,
  CrossCheckStartedSchema,
  RepoRoleResultSchema,
  SetRepoRoleInputSchema,
  StartCrossCheckInputSchema,
  MoveRepoInputSchema,
  ProjectDeletedSchema,
  ProjectInputSchema,
  ProjectListSchema,
  ProjectSchema,
  RenameProjectInputSchema,
  RepoProjectSchema,
} from "../schemas";

export const fetchProjects = createServerFn({ method: "GET" }).handler(async () =>
  engineJson(ProjectListSchema, "/projects", {}, await engineAuth()),
);

export const createProject = createServerFn({ method: "POST" })
  .validator(CreateProjectInputSchema)
  .handler(async ({ data }) =>
    engineJson(ProjectSchema, "/projects", jsonPost(JSON.stringify(data)), await engineAuth()),
  );

export const renameProject = createServerFn({ method: "POST" })
  .validator(RenameProjectInputSchema)
  .handler(async ({ data }) =>
    engineJson(
      ProjectSchema,
      `/projects/${data.projectId}`,
      { ...jsonPost(JSON.stringify({ name: data.name })), method: "PATCH" },
      await engineAuth(),
    ),
  );

export const deleteProject = createServerFn({ method: "POST" })
  .validator(ProjectInputSchema)
  .handler(async ({ data }) =>
    engineJson(ProjectDeletedSchema, `/projects/${data.projectId}`, { method: "DELETE" }, await engineAuth()),
  );

export const moveRepoToProject = createServerFn({ method: "POST" })
  .validator(MoveRepoInputSchema)
  .handler(async ({ data }) =>
    engineJson(
      RepoProjectSchema,
      `/repos/${data.repoId}/project`,
      { ...jsonPost(JSON.stringify({ projectId: data.projectId })), method: "PUT" },
      await engineAuth(),
    ),
  );

export const setRepoRole = createServerFn({ method: "POST" })
  .validator(SetRepoRoleInputSchema)
  .handler(async ({ data }) =>
    engineJson(
      RepoRoleResultSchema,
      `/repos/${data.repoId}/project-role`,
      { ...jsonPost(JSON.stringify({ role: data.role })), method: "PUT" },
      await engineAuth(),
    ),
  );

export const startCrossCheck = createServerFn({ method: "POST" })
  .validator(StartCrossCheckInputSchema)
  .handler(async ({ data }) =>
    engineJson(
      CrossCheckStartedSchema,
      `/projects/${data.projectId}/cross-check`,
      jsonPost(JSON.stringify({ runner_id: data.runner_id, max_budget_usd: data.max_budget_usd })),
      await engineAuth(),
    ),
  );
