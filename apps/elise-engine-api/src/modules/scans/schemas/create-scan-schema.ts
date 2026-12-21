import { z } from "zod";
import { SCAN_EFFORT, SCAN_PROFILE } from "#/constants";
import { documentFields } from "#/lib/document-fields";
import {
  checkScopePaths,
  ScanModelIdSchema,
  ScanQueuedSchema as ContractScanQueuedSchema,
} from "@repo/contracts/elise";
import {
  SCANS_EFFORT_MESSAGE,
  SCANS_FIX_CHECK_FINGERPRINT,
  SCANS_FIX_CHECK_FINGERPRINT_MESSAGE,
  SCANS_GIT_REF,
  SCANS_PROFILE_MESSAGE,
  SCANS_PROVIDER,
} from "#/modules/scans/constants";
import { checkArchiveSource, checkRepoAddress } from "./repo-address-schema";

export const CreateScanBodySchema = z
  .object({
    provider: SCANS_PROVIDER,
    repo: z.string().meta({
      example: "https://github.com/octocat/Hello-World",
      description:
        "The repository's https address, read by the provider's own rules. For provider upload, the app's name.",
    }),
    model: ScanModelIdSchema.optional(),
    effort: z.literal(SCAN_EFFORT, { error: SCANS_EFFORT_MESSAGE }).optional(),
    profile: z.literal(SCAN_PROFILE, { error: SCANS_PROFILE_MESSAGE }).optional(),
    max_budget_usd: z.number().positive().optional(),
    runner_id: z.uuid().optional().meta({
      description:
        "Run the scan on this Runner of the account instead of in EliseLAB's cloud. The Runner must be connected, and the repository public.",
    }),
    ref: z
      .string()
      .regex(SCANS_GIT_REF)
      .optional()
      .meta({ example: "main", description: "A branch, tag or commit to scan. Leave it out for the default branch." }),
    scope_paths: z
      .array(z.string())
      .optional()
      .meta({
        example: ["apps/api", "packages/db"],
        description:
          "Scan only these folders of the repository, written relative to its root, with no globs. At most 10. Runs on a Runner only. The Scan is a Partial Scan and never counts as a full pass in the Verdict. Leave it out to scan everything.",
      }),
    check_again: z.boolean().optional().meta({
      description:
        "Check every candidate again. Leave it out and a candidate with the same identity and quoted code as one this Account's earlier Scan of the same commit already checked keeps that status, when the Skill version, the model and the effort are the same too.",
    }),
    fix_check_of: z.string().min(1).optional().meta({
      description:
        "Make this a fix check of that Scan: verify the open problems of the Branch it read. It looks for no new problems and records no findings. The new Scan is a one-off Scan, takes no Branch place, counts toward no Verdict and decides nothing. Name a succeeded Scan of a Branch of the same repository. Runs on a Runner only, and one too old to verify is refused until it is updated.",
    }),
    fix_check_findings: z
      .array(z.string().toLowerCase().regex(SCANS_FIX_CHECK_FINGERPRINT, SCANS_FIX_CHECK_FINGERPRINT_MESSAGE))
      .min(1)
      .optional()
      .meta({
        description:
          "Check only these open problems of the first Scan's Branch, each named by its fingerprint or the first 8 or more characters of it. Goes with fix_check_of. Leave it out to check every open problem.",
      }),
    archive_id: z.uuid().optional().meta({
      description:
        "For provider upload only: the zip of the app to scan. An upload Scan runs on a Runner and takes no ref.",
    }),
  })
  .superRefine((body, ctx) => {
    checkRepoAddress(body, ctx);
    checkArchiveSource(body, ctx);
    const scope = body.scope_paths === undefined ? null : checkScopePaths(body.scope_paths);
    if (scope?.ok === false)
      ctx.addIssue({ code: "custom", path: ["scope_paths"], message: `scope_paths: ${scope.message}` });
  })
  .transform((body) => {
    const scope = body.scope_paths === undefined ? null : checkScopePaths(body.scope_paths);
    return scope?.ok ? { ...body, scope_paths: scope.paths } : body;
  });

export const ScanQueuedSchema = documentFields(ContractScanQueuedSchema, {
  skill: { example: "full" },
  effort: { example: "high" },
  profile: { example: "standard" },
  maxBudgetUsd: { example: 1 },
  scanId: { example: "zd3u73nfd-06ac9c07-b80c-45da-8fc5-ece4768b5b22" },
});

export type CreateScanBody = z.infer<typeof CreateScanBodySchema>;
export type ScanQueued = z.infer<typeof ScanQueuedSchema>;
