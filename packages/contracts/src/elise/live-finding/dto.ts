import { z } from "zod";
import {
  FINDING_FILE_MAX,
  FINDING_FUNCTION_MAX,
  FINDING_QUOTE_MAX,
  LIVE_FINDINGS_BATCH_MAX,
  MISSING_REPO_NAME_MAX,
  STATUS_REUSED_FROM_MAX,
  SUGGESTED_FIX_MAX,
} from "../constants";
import {
  ATTACK_PATH_KIND_VALUES,
  FINDING_BLOCKER_VALUES,
  FINDING_CLASS_VALUES,
  FINDING_SEVERITY_VALUES,
} from "../enums";

// -----
// The records of findings.json that a verifier decided
// (skills/security-audit/report-schema.json): the confirmed and the
// needs_validation branch. Only the fields a scan_findings row
// needs are read; the skill's own validator checked the rest. A
// rejected record is never sent and never kept. The result and a
// live batch parse the same shapes.
// -----
const EvidenceSchema = z.object({ file: z.string().min(1), line: z.number().int(), description: z.string() });

export const FindingPlainSchema = z.object({
  summary: z.string(),
  who: z.string(),
  what_happens: z.string(),
  fix: z.string().optional(),
  check: z.string().optional(),
});

const AttackPathEntrySchema = z.object({
  kind: z.enum(ATTACK_PATH_KIND_VALUES).optional().catch(undefined),
  label: z.string().optional().catch(undefined),
  file: z.string().optional().catch(undefined),
  line: z.number().int().optional().catch(undefined),
});

export const FindingIdentitySchema = z.object({
  class: z.enum(FINDING_CLASS_VALUES),
  file: z.string().min(1).max(FINDING_FILE_MAX),
  function: z.string().min(1).max(FINDING_FUNCTION_MAX).optional(),
  quote: z.string().min(1).max(FINDING_QUOTE_MAX).optional(),
});

export const MissingRepoSchema = z.object({
  name: z.string().min(1).max(MISSING_REPO_NAME_MAX),
  file: z.string().min(1).max(FINDING_FILE_MAX),
  line: z.number().int().min(1),
  quote: z.string().min(1).max(FINDING_QUOTE_MAX),
});

export const ConfirmedFindingRecordSchema = z.object({
  identity: FindingIdentitySchema.optional().catch(undefined),
  needs_login: z.boolean().optional().catch(undefined),
  status_reused_from: z.string().min(1).max(STATUS_REUSED_FROM_MAX).optional().catch(undefined),
  verdict: z.literal("confirmed"),
  fingerprint: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  severity: z.object({ overall_severity: z.enum(FINDING_SEVERITY_VALUES) }),
  evidence: z.array(EvidenceSchema).default([]),
  remediation: z.object({ strategy: z.string() }),
  plain: FindingPlainSchema.optional(),
  trace: z.array(AttackPathEntrySchema).optional(),
  fix_at: z.number().int().min(0).optional().catch(undefined),
});

export const NeedsValidationFindingRecordSchema = z.object({
  identity: FindingIdentitySchema.optional().catch(undefined),
  needs_login: z.boolean().optional().catch(undefined),
  suggested_fix: z.string().min(1).max(SUGGESTED_FIX_MAX).optional().catch(undefined),
  estimated_severity: z.enum(FINDING_SEVERITY_VALUES).optional().catch(undefined),
  missing_repo: MissingRepoSchema.optional().catch(undefined),
  status_reused_from: z.string().min(1).max(STATUS_REUSED_FROM_MAX).optional().catch(undefined),
  verdict: z.literal("needs_validation"),
  fingerprint: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  evidence: z.array(EvidenceSchema).default([]),
  validation_plan: z.object({ local: z.string().optional(), deployment: z.string().optional() }),
  blocker: z.enum(FINDING_BLOCKER_VALUES).optional().catch(undefined),
  blockers: z.array(z.string()).optional().catch(undefined),
  plain: FindingPlainSchema.optional(),
  trace: z.array(AttackPathEntrySchema).optional(),
});

export const LiveFindingRecordSchema = z.discriminatedUnion("verdict", [
  ConfirmedFindingRecordSchema,
  NeedsValidationFindingRecordSchema,
]);

// -----
// A batch from a Runner of the records that are new or changed since
// its last batch. A later record with the same fingerprint replaces
// the earlier one, in this batch and across batches. A record
// that does not parse is dropped on its own; the rest are kept.
// -----
export const SaveLiveFindingsBodySchema = z.object({
  findings: z.array(z.unknown()).max(LIVE_FINDINGS_BATCH_MAX),
});

// -----
// How much of a batch was kept. Records of a fingerprint the Scan
// does not hold yet past the per-Scan cap are dropped, not refused,
// so the Runner never retries them.
// -----
export const LiveFindingsSavedSchema = z.object({
  accepted: z.number().int().min(0),
  dropped: z.number().int().min(0),
});

export type MissingRepo = z.infer<typeof MissingRepoSchema>;
export type FindingIdentity = z.infer<typeof FindingIdentitySchema>;
export type FindingPlain = z.infer<typeof FindingPlainSchema>;
export type ConfirmedFindingRecord = z.infer<typeof ConfirmedFindingRecordSchema>;
export type NeedsValidationFindingRecord = z.infer<typeof NeedsValidationFindingRecordSchema>;
export type LiveFindingRecord = z.infer<typeof LiveFindingRecordSchema>;
export type SaveLiveFindingsBody = z.infer<typeof SaveLiveFindingsBodySchema>;
export type LiveFindingsSaved = z.infer<typeof LiveFindingsSavedSchema>;
