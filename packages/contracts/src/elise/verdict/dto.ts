import { z } from "zod";
import { SeverityCountsSchema } from "../scan/dto";

export const VERDICT_VALUES = ["pass", "fail", "needs_review", "cannot_tell"] as const;

// -----
// Why a verdict is not a pass. The first four make it
// cannot_tell (the scans cannot be trusted yet). over_limit
// makes it fail, or needs_review when nothing proven is over
// the limits, when the scans can be trusted, and is listed
// beside the others when they cannot.
// -----
export const VERDICT_REASON_VALUES = [
  "not_scanned",
  "too_few_scans",
  "unchecked_priors",
  "too_many_priors",
  "over_limit",
] as const;

// -----
// A git commit (40 hex digits), or for an upload app the SHA-256
// of a zip (64), which stands in for its commit.
// -----
export const VerdictQuerySchema = z.object({
  commit: z
    .string()
    .regex(/^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/)
    .transform((sha) => sha.toLowerCase()),
});

export const VerdictFindingSchema = z.object({
  fingerprint: z.string(),
  title: z.string(),
  severity: z.enum(["critical", "high", "medium", "low", "informational"]).nullable(),
  class: z.string(),
  file: z.string().nullable(),
  line: z.number().int().nullable(),
  impact: z.string().nullable().optional(),
  evidence: z.string().nullable().optional(),
  fix: z.string().nullable().optional(),
  needs: z.string().nullable().optional(),
});

// -----
// duplicateOf is set when the problem was dismissed as a
// duplicate: the fingerprint of the Finding kept.
// -----
export const VerdictDismissedSchema = VerdictFindingSchema.extend({
  duplicateOf: z.string().nullable().optional(),
});

export const VerdictAcceptedSchema = VerdictFindingSchema.extend({
  note: z.string(),
  acceptedUntil: z.string(),
});

export const VerdictOpenSchema = VerdictFindingSchema.extend({
  // Set when a person accepted this risk and the time ran out.
  acceptanceExpiredAt: z.string().nullable(),
});

export const VerdictSchema = z.object({
  verdict: z.enum(VERDICT_VALUES),
  // What the verdict rests on. "ai_audit": findings an AI agent wrote after reading the repo, so text planted in the repo can hide a problem and no check proves the list is complete.
  basis: z.literal("ai_audit").optional(),
  commit: z.string(),
  reasons: z.array(z.object({ code: z.enum(VERDICT_REASON_VALUES), message: z.string() })),
  // Weight, not a count: a quick scan adds 0.5 (VERDICT_SCAN_WEIGHTS). Before scan profiles both were integers, and an old dashboard rejects a half.
  scans: z.object({ required: z.number().min(0), counted: z.number().min(0), ids: z.array(z.string()) }),
  limits: z.object({ critical: z.number().int(), high: z.number().int(), medium: z.number().int() }),
  counts: SeverityCountsSchema.extend({ needsValidation: z.number().int().min(0) }),
  open: z.array(VerdictOpenSchema),
  accepted: z.array(VerdictAcceptedSchema),
  dismissed: z.array(VerdictDismissedSchema),
});

export type VerdictValue = (typeof VERDICT_VALUES)[number];
export type VerdictReasonCode = (typeof VERDICT_REASON_VALUES)[number];
export type VerdictQuery = z.infer<typeof VerdictQuerySchema>;
export type VerdictFinding = z.infer<typeof VerdictFindingSchema>;
export type Verdict = z.infer<typeof VerdictSchema>;
