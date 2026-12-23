import { z } from "zod";
import { ScanStateSchema } from "../scan";
import { SOURCE_APP_SETUP_CODE_MAX, SOURCE_REPO_CHECK_MAX_CAP_USD, SOURCE_REPO_NAME_PATTERN } from "./constants";

export const SourceAppInstallBodySchema = z.object({
  code: z.string().trim().min(1).max(SOURCE_APP_SETUP_CODE_MAX),
});

export const SourceAppInstallSchema = z.object({
  installId: z.string(),
  installedAt: z.iso.datetime(),
  uninstalledAt: z.iso.datetime().nullable(),
});

export const SourceAppInstallsSchema = z.object({ installs: z.array(SourceAppInstallSchema) });

export const SourceAppWebhookResultSchema = z.object({ handled: z.boolean() });

// -----
// The part of Source's `installation` webhook that Elise reads.
// The install id may arrive as a number or a string.
// -----
export const SourceAppInstallationEventSchema = z.object({
  action: z.string(),
  installation: z.object({ id: z.union([z.string(), z.number()]).transform(String) }),
});

// -----
// The pull request check of one repo (spec #1150). `repo` is Source's
// full name, `owner/name`. The Budget cap starts at the one Scan cap and
// the Runner owner can only lower it.
// -----
export const SourceRepoNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(SOURCE_REPO_NAME_PATTERN, "repo: must be owner/name");

export const SourceRepoCheckBodySchema = z.object({
  installId: z.string().trim().min(1).max(100),
  repo: SourceRepoNameSchema,
  runnerId: z.uuid(),
  budgetCapUsd: z.number().min(1).max(SOURCE_REPO_CHECK_MAX_CAP_USD).optional(),
});

export const SourceRepoCheckParamSchema = z.object({ checkId: z.uuid() });
export const SourceInstallParamSchema = z.object({ installId: z.string().trim().min(1).max(100) });

export const SourceRepoCheckSchema = z.object({
  id: z.uuid(),
  installId: z.string(),
  repo: z.string(),
  runnerId: z.uuid(),
  budgetCapUsd: z.number(),
  enabled: z.boolean(),
});

export const SourceInstallReposSchema = z.object({
  repos: z.array(z.object({ repo: z.string(), check: SourceRepoCheckSchema.nullable() })),
});

// -----
// The part of Source's `pull_request` webhook that Elise reads. The
// `draft` is documented; `fork` and `head_repo_full_name` are not. A missing
// `draft` means not a draft. A pull request is scanned only when
// `head_repo_full_name` is there and equals the base repository (and `fork`
// is not true): a payload that does not say fails closed.
// -----
export const SourcePullRequestEventSchema = z.object({
  action: z.string(),
  installation: z.object({ id: z.union([z.string(), z.number()]).transform(String) }),
  repository: z.object({ full_name: z.string() }),
  pull_request: z.object({
    number: z.number().int(),
    head_sha: z.string().min(1),
    head_ref: z.string().min(1),
    base_ref: z.string().min(1),
    draft: z.boolean().optional(),
    fork: z.boolean().optional(),
    head_repo_full_name: z.string().optional(),
  }),
});

// -----
// The Elise page behind the card's Scan buttons: one pull request of an
// install, by repo and number. `canStart` is true only for the signed-in
// Runner owner of an enabled check. `sameRepo` is false for a fork or a
// payload that did not say where the head is.
// -----
export const SourcePullParamSchema = z.object({
  installId: z.string().trim().min(1).max(100),
  owner: z.string().trim().toLowerCase().min(1).max(100),
  name: z.string().trim().toLowerCase().min(1).max(100),
  prNumber: z.coerce.number().int().positive(),
});

export const SourcePullSchema = z.object({
  installId: z.string(),
  repo: z.string(),
  prNumber: z.number().int(),
  headSha: z.string(),
  headRepo: z.string().nullable(),
  sameRepo: z.boolean(),
  draft: z.boolean(),
  checkEnabled: z.boolean(),
  canStart: z.boolean(),
  scan: z.object({ scanId: z.string(), status: ScanStateSchema, text: z.string() }).nullable(),
});

export const SourcePullScanStartedSchema = z.object({ scanId: z.string() });

export type SourcePull = z.infer<typeof SourcePullSchema>;
export type SourcePullScanStarted = z.infer<typeof SourcePullScanStartedSchema>;
export type SourceRepoCheckBody = z.infer<typeof SourceRepoCheckBodySchema>;
export type SourceRepoCheck = z.infer<typeof SourceRepoCheckSchema>;
export type SourceInstallRepos = z.infer<typeof SourceInstallReposSchema>;
export type SourcePullRequestEvent = z.infer<typeof SourcePullRequestEventSchema>;
export type SourceAppInstallBody = z.infer<typeof SourceAppInstallBodySchema>;
export type SourceAppInstall = z.infer<typeof SourceAppInstallSchema>;
export type SourceAppInstalls = z.infer<typeof SourceAppInstallsSchema>;
export type SourceAppInstallationEvent = z.infer<typeof SourceAppInstallationEventSchema>;
