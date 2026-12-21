import { z } from "zod";
import { FINDING_TRIAGE_STATUS_VALUES, REPO_FINDING_STATE_VALUES } from "@repo/contracts/elise";

// -----
// The accept-risk dialog: why, and for how many days (a select, so a string).
// -----
export const RiskDetailsSchema = z.object({
  note: z
    .string()
    .trim()
    .min(1, "Write why it is acceptable to ship with this, so the next person understands the decision."),
  days: z.string(),
});

export const DismissalDetailsSchema = z.object({
  note: z.string().trim().min(1, "Write what you checked, so the next person can see why this is not a problem."),
});

export {
  AcceptedRiskCheckSchema,
  CheckAcceptedRiskBodySchema,
  FindingTriageBodySchema,
  FindingTriageSchema,
} from "@repo/contracts/elise";
export type {
  AcceptedRiskCheck,
  EarlierDecision,
  Finding,
  FindingTriage,
  FindingTriageBody,
} from "@repo/contracts/elise";

export type FindingTriageStatus = (typeof FINDING_TRIAGE_STATUS_VALUES)[number];
export type FindingState = (typeof REPO_FINDING_STATE_VALUES)[number];
