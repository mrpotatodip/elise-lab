import { z } from "zod";
import { SOURCE_APP_SETUP_CODE_MAX, SourceRepoNameSchema } from "@repo/contracts/elise";
import { SOURCE_CHECK_CAP_ERROR } from "../constants";
import { sourceCheckCapOf } from "../utils/source-check";

export {
  SourceAppInstallBodySchema,
  SourceAppInstallsSchema,
  SourceInstallParamSchema,
  SourceInstallReposSchema,
  SourcePullScanStartedSchema,
  SourcePullSchema,
  SourceRepoCheckBodySchema,
  SourceRepoCheckParamSchema,
  SourceRepoCheckSchema,
} from "@repo/contracts/elise";
export type {
  SourceAppInstall,
  SourceAppInstalls,
  SourceInstallRepos,
  SourcePull,
  SourceRepoCheck,
  SourceRepoCheckBody,
} from "@repo/contracts/elise";

export const SourcePullSearchSchema = z.object({
  install: z.string().trim().min(1).max(100),
  repo: SourceRepoNameSchema,
  pr: z.coerce.number().int().positive(),
});

export const SourcePullLinkSchema = SourcePullSearchSchema.or(z.object({ pr: z.undefined() })).catch({ pr: undefined });

export type SourcePullSearch = z.infer<typeof SourcePullSearchSchema>;

export const SourceCheckFormSchema = z.object({
  runnerId: z.uuid(),
  cap: z.string().refine((text) => sourceCheckCapOf(text) !== null, SOURCE_CHECK_CAP_ERROR),
});

export const SourceAppInstalledSchema = z.object({ installId: z.string() });

export const SourceAppSetupSearchSchema = z.object({
  code: z.string().trim().min(1).max(SOURCE_APP_SETUP_CODE_MAX).optional().catch(undefined),
  install: z.string().optional().catch(undefined),
});
