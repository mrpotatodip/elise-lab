import { z } from "zod";
import {
  CreateProjectBodySchema,
  MoveRepoBodySchema,
  ProjectNameSchema,
  ProjectParamSchema,
  REPO_ROLE_MAX,
  RenameProjectBodySchema,
  SetRepoRoleBodySchema,
  StartCrossCheckBodySchema,
} from "@repo/contracts/elise";

export {
  CrossCheckStartedSchema,
  REPO_ROLE_MAX,
  RepoRoleResultSchema,
  PROJECT_LIMIT_PER_TENANT,
  PROJECT_NAME_MAX,
  ProjectDeletedSchema,
  ProjectListSchema,
  ProjectSchema,
  RepoProjectSchema,
} from "@repo/contracts/elise";
export type { Project, ProjectList } from "@repo/contracts/elise";

export const CreateProjectInputSchema = CreateProjectBodySchema;
export const ProjectInputSchema = ProjectParamSchema;
export const RenameProjectInputSchema = ProjectParamSchema.and(RenameProjectBodySchema);
export const MoveRepoInputSchema = MoveRepoBodySchema.extend({ repoId: z.uuid() });

export const SetRepoRoleInputSchema = SetRepoRoleBodySchema.extend({ repoId: z.uuid() });
export const StartCrossCheckInputSchema = StartCrossCheckBodySchema.extend({ projectId: z.uuid() });

export const ProjectNameDetailsSchema = z.object({ name: ProjectNameSchema });

export const RepoRoleDetailsSchema = z.object({ role: z.string().max(REPO_ROLE_MAX) });
