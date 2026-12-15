import { z } from "zod";
import { PROJECT_NAME_MAX, REPO_ROLE_MAX } from "../constants";
import { CrossCheckRunSchema } from "../cross-check";

export const ProjectIdSchema = z.uuid();

export const ProjectParamSchema = z.object({
  projectId: ProjectIdSchema,
});

export const ProjectNameSchema = z
  .string()
  .trim()
  .min(1, "Give the project a name.")
  .max(PROJECT_NAME_MAX, `Use ${PROJECT_NAME_MAX} characters or fewer.`);

export const CreateProjectBodySchema = z.object({
  name: ProjectNameSchema,
});

export const RenameProjectBodySchema = CreateProjectBodySchema;

export const ProjectSchema = z.object({
  id: ProjectIdSchema,
  name: z.string(),
  createdAt: z.iso.datetime(),
  crossCheck: CrossCheckRunSchema.nullable().optional(),
});

export const ProjectListSchema = z.array(ProjectSchema);

export const ProjectDeletedSchema = z.object({ id: ProjectIdSchema });

export const MoveRepoBodySchema = z.object({
  projectId: ProjectIdSchema.nullable(),
});

export const RepoProjectSchema = z.object({
  repoId: z.uuid(),
  projectId: ProjectIdSchema.nullable(),
});

export const RepoRoleSchema = z
  .string()
  .trim()
  .min(1, "Give the role a name.")
  .max(REPO_ROLE_MAX, `Use ${REPO_ROLE_MAX} characters or fewer.`);

export const SetRepoRoleBodySchema = z.object({
  role: RepoRoleSchema.nullable(),
});

export const RepoRoleResultSchema = z.object({
  repoId: z.uuid(),
  role: z.string().nullable(),
});

export type ProjectParam = z.infer<typeof ProjectParamSchema>;
export type CreateProjectBody = z.infer<typeof CreateProjectBodySchema>;
export type RenameProjectBody = z.infer<typeof RenameProjectBodySchema>;
export type Project = z.infer<typeof ProjectSchema>;
export type ProjectList = z.infer<typeof ProjectListSchema>;
export type ProjectDeleted = z.infer<typeof ProjectDeletedSchema>;
export type MoveRepoBody = z.infer<typeof MoveRepoBodySchema>;
export type RepoProject = z.infer<typeof RepoProjectSchema>;
export type SetRepoRoleBody = z.infer<typeof SetRepoRoleBodySchema>;
export type RepoRoleResult = z.infer<typeof RepoRoleResultSchema>;
