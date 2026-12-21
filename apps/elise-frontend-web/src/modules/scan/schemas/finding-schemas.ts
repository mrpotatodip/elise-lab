import { z } from "zod";
import type {
  AttackPathStep,
  CrossCheckVerdict,
  Finding as RecordedFinding,
  FindingPlain,
  FindingTriage,
  MissingRepo,
  RepoFinding,
} from "@repo/contracts/elise";

export const SEVERITIES = ["critical", "high", "medium", "low", "informational"] as const;

const SeveritySchema = z.enum(SEVERITIES);

const PlaceSchema = z.object({ file: z.string(), line: z.number() });

// -----
// An old lite Scan wrote a flat finding, a Scan on a profile writes a nested
// one (see apps/elise-engine-api/skills/*/). Both reduce to this shape;
// __tests__/finding-schemas.test.ts covers both.
// -----
const LiteFindingSchema = z
  .object({
    status: z.enum(["confirmed", "needs_validation"]),
    severity: SeveritySchema.nullable().catch(null),
    title: z.string(),
    location: z.array(PlaceSchema).default([]),
  })
  .transform((f) => ({ title: f.title, state: f.status, severity: f.severity, place: f.location[0] ?? null }));

const FullFindingSchema = z
  .object({
    verdict: z.enum(["confirmed", "needs_validation", "rejected"]),
    title: z.string(),
    severity: z.object({ overall_severity: SeveritySchema }).optional(),
    evidence: z.array(PlaceSchema).default([]),
  })
  .transform((f) => ({
    title: f.title,
    state: f.verdict,
    severity: f.severity?.overall_severity ?? null,
    place: f.evidence[0] ?? null,
  }));

const FindingSchema = z.union([LiteFindingSchema, FullFindingSchema]);

// -----
// One malformed item must not hide the rest, so each is parsed alone.
// -----
export const FindingsFileSchema = z.array(z.unknown()).transform((items) =>
  items.flatMap((item) => {
    const parsed = FindingSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  }),
);

export type Severity = (typeof SEVERITIES)[number];
export type FindingDetail = {
  class: string;
  actor: string | null;
  impact: string | null;
  evidence: string | null;
  fix: string | null;
  needs: string | null;
  statusReusedFrom?: string | null;
  plain?: FindingPlain;
  attackPath?: AttackPathStep[];
  crossCheck?: CrossCheckVerdict | null;
  needsLogin?: boolean | null;
  estimatedSeverity?: Severity | null;
  missingRepo?: MissingRepo | null;
  triage: Pick<FindingTriage, "status" | "note" | "acceptedUntil"> | null;
};

export type Finding = {
  title: string;
  state: "confirmed" | "needs_validation" | "rejected";
  severity: Severity | null;
  place: { file: string; line: number | null } | null;
  detail?: FindingDetail;
  fingerprint?: string;
  branch?: { fixedByScan: boolean; unchecked: boolean; checkedNotFound: boolean; scansDisagree?: boolean };
};

export const OverviewSchema = z.object({
  total: z.number(),
  hasMore: z.boolean(),
  byState: z.object({ queued: z.number(), running: z.number(), succeeded: z.number(), failed: z.number() }),
  severity: z.object({
    critical: z.number(),
    high: z.number(),
    medium: z.number(),
    low: z.number(),
    informational: z.number(),
  }),
  needsValidation: z.number(),
  repos: z.number(),
});

export type Overview = z.infer<typeof OverviewSchema>;

export { FindingListSchema } from "@repo/contracts/elise";

type BranchMarks = Partial<Pick<RepoFinding, "state" | "unchecked" | "checkedNotFound" | "scansDisagree">>;

export const fromRecorded = (f: RecordedFinding & BranchMarks): Finding => ({
  title: f.title,
  fingerprint: f.fingerprint,
  state: f.status,
  severity: f.severity,
  place: f.file ? { file: f.file, line: f.line } : null,
  branch: f.state && {
    fixedByScan: f.state === "fixed_by_code",
    unchecked: f.unchecked ?? false,
    checkedNotFound: f.checkedNotFound ?? false,
    scansDisagree: f.scansDisagree ?? false,
  },
  detail: {
    class: f.class,
    actor: f.actor,
    impact: f.impact,
    evidence: f.evidence,
    fix: f.fix,
    needs: f.needs,
    statusReusedFrom: f.statusReusedFrom,
    plain: f.plain,
    attackPath: f.attackPath,
    crossCheck: f.crossCheck,
    needsLogin: f.needsLogin,
    estimatedSeverity: f.estimatedSeverity,
    missingRepo: f.missingRepo,
    triage: f.triage ? { status: f.triage.status, note: f.triage.note, acceptedUntil: f.triage.acceptedUntil } : null,
  },
});
