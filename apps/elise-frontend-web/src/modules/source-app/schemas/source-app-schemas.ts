import { z } from "zod";
import { SOURCE_APP_SETUP_CODE_MAX } from "@repo/contracts/elise";

export {
  SourceAppInstallBodySchema,
  SourceAppInstallsSchema,
  SourceInstallParamSchema,
  SourceInstallReposSchema,
  SourceRepoCheckBodySchema,
  SourceRepoCheckParamSchema,
  SourceRepoCheckSchema,
} from "@repo/contracts/elise";
export type {
  SourceAppInstall,
  SourceAppInstalls,
  SourceInstallRepos,
  SourceRepoCheck,
  SourceRepoCheckBody,
} from "@repo/contracts/elise";

export const SourceAppInstalledSchema = z.object({ installId: z.string() });

export const SourceAppSetupSearchSchema = z.object({
  code: z.string().trim().min(1).max(SOURCE_APP_SETUP_CODE_MAX).optional().catch(undefined),
  install: z.string().optional().catch(undefined),
});
