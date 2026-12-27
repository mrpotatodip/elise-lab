import { z } from "zod";
import { ACCEPTED_RISK_MAX_DAYS, SCAN_MODEL_ID_MAX } from "../constants";
import { CrossCheckVerdictSchema } from "../cross-check";
import { FindingPlainSchema, MissingRepoSchema } from "../live-finding";
import { ScanArchiveRefSchema } from "../upload/dto";
import {
  ATTACK_PATH_KIND_VALUES,
  FINDING_LATEST_SCAN_VALUES,
  FIX_CHECK_ANSWER_VALUES,
  FINDING_SEVERITY_VALUES,
  FINDING_STATUS_VALUES,
  FINDING_TRIAGE_STATUS_VALUES,
  REPO_FINDING_STATE_VALUES,
  RUNNER_JOB_PHASE_VALUES,
  SCAN_FAILURE_CODE_VALUES,
  SCAN_KIND_VALUES,
  SCAN_START_CHANNEL_VALUES,
  SCAN_STATE_VALUES,
  SCAN_STEP_VALUES,
  SOURCE_PROVIDER_VALUES,
} from "../enums";
import { SCAN_SCOPE_PATHS_MAX } from "./scope-paths";

export const SCAN_MODELS = ["claude-sonnet-5-5", "claude-haiku-5-5"] as const;
export const SCAN_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
const SCAN_MODEL_ID_REFUSAL = `not a model ID: letters, digits and . _ - : @ / [ ], at most ${SCAN_MODEL_ID_MAX}`;
export const ScanModelIdSchema = z
  .string()
  .max(SCAN_MODEL_ID_MAX, SCAN_MODEL_ID_REFUSAL)
  .regex(/^[A-Za-z0-9][\w.:@/[\]-]*$/, SCAN_MODEL_ID_REFUSAL);
export type ScanModelId = z.infer<typeof ScanModelIdSchema>;
export const SCAN_SKILLS = ["lite", "full"] as const;
export const SCAN_PROFILES = ["quick", "standard", "deep"] as const;
// -----
// What a Profile check says a Runner Scan met: a profile, or none
// of them. Stored as text, so it is not a database enum.
// -----
export const PROFILE_MET_VALUES = [...SCAN_PROFILES, "none"] as const;
export type ProfileMetValue = (typeof PROFILE_MET_VALUES)[number];

// -----
// Responses: what GET /scans and GET /scans/:scanId answer
// -----
export const ScanStateSchema = z.enum(SCAN_STATE_VALUES);

export const ScanOptionsSchema = z.object({
  skill: z.enum(SCAN_SKILLS),
  model: z.string().min(1).max(SCAN_MODEL_ID_MAX),
  effort: z.enum(SCAN_EFFORTS),
  profile: z.enum(SCAN_PROFILES),
  maxBudgetUsd: z.number().positive(),
  scopePaths: z.array(z.string()).max(SCAN_SCOPE_PATHS_MAX).optional(),
});

// -----
// What a scan spent. Tokens come from the agent's own
// report; costUsd is its estimate at the model's list price.
// -----
export const ScanSpendSchema = z.object({
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cacheReadTokens: z.number().int().min(0),
  cacheWriteTokens: z.number().int().min(0),
  costUsd: z.number().min(0),
  turns: z.number().int().min(0).nullable(),
  durationMs: z.number().int().min(0).nullable(),
});

// -----
// What one Phase of a Scan spent. The Phases a Scan ran add up to
// its total, within rounding.
// -----
export const ScanPhaseUsageSchema = ScanSpendSchema.extend({
  phase: z.enum(RUNNER_JOB_PHASE_VALUES),
});

// -----
// phases is the split of the total by Phase, in the order they ran.
// Absent for a Scan from before the split was recorded, and for a
// Scan that has not read its usage.
// -----
export const ScanUsageSchema = ScanSpendSchema.extend({
  phases: z.array(ScanPhaseUsageSchema).nullish(),
});

// -----
// A file the scan saved. The bytes live in R2; this row
// in Neon says what exists, how big it is, and its key.
// -----
export const ScanArtifactSchema = z.object({
  name: z.string(),
  sizeBytes: z.number().int().min(0),
  contentType: z.string(),
});

// -----
// What a finished scan found, so a list needs no extra fetch.
// carried are findings an earlier scan of the repo, on
// any branch, already held; new are the rest. Null for a
// scan that has no recorded findings.
// -----
export const SeverityCountsSchema = z.object({
  critical: z.number().int().min(0),
  high: z.number().int().min(0),
  medium: z.number().int().min(0),
  low: z.number().int().min(0),
  informational: z.number().int().min(0),
});

// -----
// How the agent answered for the problems it was given to
// re-check: given, still there (carried), gone (closed) and
// left unchecked. "12 given, 0 carried, 0 closed" means the
// agent did not do the re-check. Null when none were asked.
// -----
export const RecheckTallySchema = z.object({
  given: z.number().int().min(0),
  carried: z.number().int().min(0),
  closed: z.number().int().min(0),
  unchecked: z.number().int().min(0),
});

export const ScanSummarySchema = z.object({
  total: z.number().int().min(0),
  severity: SeverityCountsSchema,
  needsValidation: z.number().int().min(0),
  new: z.number().int().min(0),
  carried: z.number().int().min(0),
  recheck: RecheckTallySchema.nullable(),
});

// -----
// The Runner a scan ran on: its ID and the name the account gave
// it. The name stays after the Runner is removed. Absent for a
// scan that ran in EliseLAB's cloud. ownerName is the Runner
// owner's name, null when the name is gone.
// -----
export const ScanRunnerSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  ownerName: z.string().nullish(),
});

// -----
// Who started a Scan (the Starter): the person's name, null inside
// when the name is gone. The email, the CLI access and the hint
// never appear. A Scan with no Starter answers null for the whole.
// -----
export const ScanStarterSchema = z.object({ name: z.string().nullable() });

export const CommitTotalsSchema = z.object({
  findings: z.number().int().min(0),
  scans: z.number().int().min(2),
  unfinished: z.number().int().min(0),
  reportedBy: z.record(z.string(), z.number().int().min(1)),
});

export const ScanStatusSchema = ScanOptionsSchema.extend({
  scanId: z.string(),
  accountId: z.string(),
  repo: z.string(),
  repoId: z.uuid(),
  isPrivate: z.boolean().nullish(),
  commitSha: z.string().nullish(),
  ref: z.string().nullish(),
  branch: z.string().nullish(),
  branchId: z.uuid().nullish(),
  untrackedReason: z.string().nullish(),
  // The chain of attempts (ADR 0016): the Scan this one resumes, and the Scan that resumed it.
  resumesScanId: z.string().nullish(),
  resumedByScanId: z.string().nullish(),
  fixCheckOf: z.string().nullish(),
  verifyOnly: z.boolean().optional(),
  kind: z.enum(SCAN_KIND_VALUES).optional(),
  profileMet: z.enum(PROFILE_MET_VALUES).nullish(),
  signalPairsSkipped: z.number().int().min(0).nullish(),
  partial: z.boolean().nullish(),
  status: ScanStateSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  finishedAt: z.string().nullable(),
  error: z.string().nullable(),
  failureCode: z.enum(SCAN_FAILURE_CODE_VALUES).nullish(),
  files: z.array(z.string()).nullable(),
  artifacts: z.array(ScanArtifactSchema).nullish(),
  step: z.enum(SCAN_STEP_VALUES).nullish(),
  usage: ScanUsageSchema.nullish(),
  summary: ScanSummarySchema.nullish(),
  runner: ScanRunnerSchema.nullish(),
  startedBy: ScanStarterSchema.nullish(),
  startChannel: z.enum(SCAN_START_CHANNEL_VALUES).nullish(),
  archive: ScanArchiveRefSchema.nullish(),
  commitTotals: CommitTotalsSchema.optional(),
});

export const ScanListSchema = z.object({
  scans: z.array(ScanStatusSchema),
  nextCursor: z.string().nullable(),
});

export const ScanQueuedSchema = ScanOptionsSchema.extend({
  scanId: z.string(),
  status: z.literal("queued"),
});

export type SeverityCounts = z.infer<typeof SeverityCountsSchema>;
export type RecheckTally = z.infer<typeof RecheckTallySchema>;
export type ScanSummary = z.infer<typeof ScanSummarySchema>;
export type ScanArtifact = z.infer<typeof ScanArtifactSchema>;
export type ScanUsage = z.infer<typeof ScanUsageSchema>;
export type ScanPhaseUsage = z.infer<typeof ScanPhaseUsageSchema>;
export type ScanState = z.infer<typeof ScanStateSchema>;
export type ScanRunner = z.infer<typeof ScanRunnerSchema>;
export type ScanStarter = z.infer<typeof ScanStarterSchema>;
export type CommitTotals = z.infer<typeof CommitTotalsSchema>;
export type ScanStatus = z.infer<typeof ScanStatusSchema>;
export type ScanList = z.infer<typeof ScanListSchema>;
export type ScanQueued = z.infer<typeof ScanQueuedSchema>;

// -----
// GET /usage: what the account spent this month (UTC) and what is left.
// reservedUsd is the cap of the scans that are still running.
// budgetApplies says whether the monthly budget can stop a new scan:
// false for an account that pays for its scans itself (its own key)
// and has no budget an admin set, so a spent budget blocks nothing.
// Absent from an older engine, which means it applies.
// -----
export const UsageSchema = z.object({
  month: z.string(),
  budgetApplies: z.boolean().optional(),
  budgetUsd: z.number().min(0),
  allowanceUsd: z.number().min(0).optional(),
  spentUsd: z.number().min(0),
  reservedUsd: z.number().min(0),
  remainingUsd: z.number(),
  scans: z.number().int().min(0),
  tokens: z.object({
    input: z.number().int().min(0),
    output: z.number().int().min(0),
    cacheRead: z.number().int().min(0),
    cacheWrite: z.number().int().min(0),
  }),
});

// -----
// PATCH /usage/budget: the monthly budget an admin sets, in dollars.
// null goes back to the platform default. allowanceUsd in the usage
// is the most it may be; only the operator changes that.
// -----
export const UpdateUsageBudgetBodySchema = z.object({
  monthlyBudgetUsd: z.number().min(0).multipleOf(0.01).nullable(),
});

// -----
// GET /usage/budget/changes: the last budget changes, newest first.
// fromUsd and toUsd are null when the account was on the default.
// by is null when the login behind the change is gone.
// -----
export const UsageBudgetChangeSchema = z.object({
  at: z.string(),
  by: z.string().nullable(),
  fromUsd: z.number().min(0).nullable(),
  toUsd: z.number().min(0).nullable(),
});

export const UsageBudgetChangesSchema = z.array(UsageBudgetChangeSchema);

// -----
// GET /usage/changes: every recent change to the account's scan
// settings, newest first: the budget, and the Anthropic key being
// set or removed. A key change carries its last four characters,
// never the key. by is null when the login behind it is gone.
// -----
const SettingsChangeBase = { at: z.string(), by: z.string().nullable() };

export const SettingsChangeSchema = z.discriminatedUnion("kind", [
  z.object({
    ...SettingsChangeBase,
    kind: z.literal("budget"),
    fromUsd: z.number().min(0).nullable(),
    toUsd: z.number().min(0).nullable(),
  }),
  z.object({ ...SettingsChangeBase, kind: z.literal("anthropic_key_set"), lastFour: z.string().nullable() }),
  z.object({ ...SettingsChangeBase, kind: z.literal("anthropic_key_removed"), lastFour: z.string().nullable() }),
]);

export const SettingsChangesSchema = z.array(SettingsChangeSchema);

// -----
// /usage/anthropic-key: the Anthropic key an account's scans use.
// source "platform" is the default; "account" is a key the account
// brought. The key itself is never returned, only its last four.
// -----
export const AnthropicKeySchema = z.object({
  source: z.enum(["platform", "account"]),
  lastFour: z.string().length(4).nullable(),
  updatedAt: z.string().nullable(),
});

export const SetAnthropicKeyBodySchema = z.object({
  apiKey: z.string().trim().min(20).max(300).startsWith("sk-ant-"),
});

// -----
// GET /findings and PUT /findings/triage
// -----
export const FindingTriageSchema = z.object({
  status: z.enum(FINDING_TRIAGE_STATUS_VALUES),
  note: z.string().nullable(),
  acceptedUntil: z.string().nullable(),
  duplicateOf: z.string().nullable().default(null),
  updatedAt: z.string(),
  decidedBy: z.string().nullable().default(null),
});

export const EarlierDecisionSchema = z.object({
  status: z.enum(FINDING_TRIAGE_STATUS_VALUES),
  decidedBy: z.string().nullable(),
  decidedAt: z.string(),
  acceptedUntil: z.string().nullable(),
});

export const AttackPathStepSchema = z.object({
  kind: z.enum(ATTACK_PATH_KIND_VALUES),
  label: z.string(),
  file: z.string(),
  line: z.number().int(),
  fix: z.literal(true).optional(),
});

export const FindingSchema = z.object({
  id: z.uuid(),
  scanId: z.string(),
  repo: z.string(),
  findingId: z.string(),
  fingerprint: z.string(),
  status: z.enum(FINDING_STATUS_VALUES),
  severity: z.enum(FINDING_SEVERITY_VALUES).nullable(),
  title: z.string(),
  class: z.string(),
  file: z.string().nullable(),
  line: z.number().int().nullable(),
  actor: z.string().nullable(),
  impact: z.string().nullable(),
  evidence: z.string().nullable(),
  fix: z.string().nullable(),
  needs: z.string().nullable(),
  plain: FindingPlainSchema.optional(),
  attackPath: z.array(AttackPathStepSchema).optional(),
  createdAt: z.string(),
  triage: FindingTriageSchema.nullable(),
  crossCheck: CrossCheckVerdictSchema.nullable().optional(),
  earlierDecision: EarlierDecisionSchema.nullable().optional(),
  needsLogin: z.boolean().nullable().optional(),
  estimatedSeverity: z.enum(FINDING_SEVERITY_VALUES).nullable().optional(),
  missingRepo: MissingRepoSchema.nullable().optional(),
  statusReusedFrom: z.string().nullable().optional(),
});

export const FindingListItemSchema = FindingSchema.extend({
  open: z.boolean().optional(),
  latestScan: z.enum(FINDING_LATEST_SCAN_VALUES).optional(),
});

export const FindingListSchema = z.object({
  findings: z.array(FindingListItemSchema),
  nextCursor: z.string().nullable(),
  scanned: z.boolean().optional(),
});

export const FindingsQuerySchema = z.object({
  repo: z.string().optional(),
  scanId: z.string().optional(),
  severity: z.enum(FINDING_SEVERITY_VALUES).optional(),
  status: z.enum(FINDING_STATUS_VALUES).optional(),
  triage: z.enum(FINDING_TRIAGE_STATUS_VALUES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().regex(/^\d+$/).optional(),
});

// -----
// An accepted risk needs a reason and a number of days (at most
// ACCEPTED_RISK_MAX_DAYS); no other status takes days. A
// duplicate names the fingerprint of the Finding kept (ADR
// 0012); no other status takes one.
// -----
export const FindingTriageBodySchema = z
  .object({
    repo: z.string().min(1),
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
    status: z.enum(FINDING_TRIAGE_STATUS_VALUES),
    note: z.string().max(2000).nullish(),
    acceptDays: z.number().int().min(1).max(ACCEPTED_RISK_MAX_DAYS).optional(),
    duplicateOf: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    signalId: z.uuid().optional(),
  })
  .superRefine((body, ctx) => {
    if (body.signalId !== undefined && body.status !== "accepted_risk") {
      ctx.addIssue({
        code: "custom",
        path: ["signalId"],
        message: "Only an accepted risk takes the Signal it was saved over",
      });
    }
    if (body.status === "duplicate" && body.duplicateOf === undefined) {
      ctx.addIssue({ code: "custom", path: ["duplicateOf"], message: "A duplicate needs the Finding it duplicates" });
    } else if (body.status !== "duplicate" && body.duplicateOf !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["duplicateOf"],
        message: "Only a duplicate takes a Finding it duplicates",
      });
    }
    if (body.status === "accepted_risk") {
      if (!body.note?.trim())
        ctx.addIssue({ code: "custom", path: ["note"], message: "An accepted risk needs a reason" });
      if (body.acceptDays === undefined)
        ctx.addIssue({ code: "custom", path: ["acceptDays"], message: "An accepted risk needs a number of days" });
    } else if (body.acceptDays !== undefined) {
      ctx.addIssue({ code: "custom", path: ["acceptDays"], message: "Only an accepted risk takes days" });
    }
  });

export type Usage = z.infer<typeof UsageSchema>;
export type UpdateUsageBudgetBody = z.infer<typeof UpdateUsageBudgetBodySchema>;
export type AnthropicKey = z.infer<typeof AnthropicKeySchema>;
export type SetAnthropicKeyBody = z.infer<typeof SetAnthropicKeyBodySchema>;
export type UsageBudgetChange = z.infer<typeof UsageBudgetChangeSchema>;
export type SettingsChange = z.infer<typeof SettingsChangeSchema>;
export type FindingTriage = z.infer<typeof FindingTriageSchema>;
export type EarlierDecision = z.infer<typeof EarlierDecisionSchema>;
export type Finding = z.infer<typeof FindingSchema>;
export type FindingListItem = z.infer<typeof FindingListItemSchema>;
export type FindingList = z.infer<typeof FindingListSchema>;
export type FindingsQuery = z.infer<typeof FindingsQuerySchema>;
export type FindingTriageBody = z.infer<typeof FindingTriageBodySchema>;

// -----
// Repos: one record per repo an account scans, with its history
// -----

// -----
// What is open on a branch: its findings are the merge of every
// succeeded Scan of the branch. unchecked counts the open
// problems that are not in the latest full Scan: the newest
// Scan of the branch that weighs in a Verdict did not see them,
// and no Scan closes a problem.
// -----
export const RepoOpenSchema = z.object({
  total: z.number().int().min(0),
  severity: SeverityCountsSchema,
  needsValidation: z.number().int().min(0),
  regressed: z.number().int().min(0),
  unchecked: z.number().int().min(0),
});

// -----
// open is the default branch's: a problem on two branches
// is not counted twice. The detail has the counts of each.
// branchNames are the tracked branches, oldest first, so a list
// can show them without opening each repo.
// isPrivate is what GitHub said at the last scan request: null when
// no connected install covered the repo. It is optional so an older
// engine that does not send it still parses.
// provider and host, with canonical as the path, are the Repo's
// identity; host is null for an upload app. Optional so an older
// engine still parses: a Repo without them is github on github.com.
// lastScan* is the newest Scan of any branch. defaultBranchScan is
// the default branch's own newest, the one that belongs beside open. A
// Scan that ended before its branch was recorded counts for the branch
// it asked for, or for the default when it asked for none. Null when
// there is no such Scan, absent from an older engine.
// -----
export const SourceProviderSchema = z.enum(SOURCE_PROVIDER_VALUES);

export const RepoSchema = z.object({
  id: z.uuid(),
  provider: SourceProviderSchema.optional(),
  host: z.string().nullable().optional(),
  url: z.string(),
  canonical: z.string(),
  isPrivate: z.boolean().nullable().optional(),
  projectId: z.uuid().nullable().optional(),
  role: z.string().nullable().optional(),
  defaultBranch: z.string().nullable(),
  branchNames: z.array(z.string()),
  scans: z.number().int().min(0),
  lastScanId: z.string().nullable(),
  lastScanStatus: ScanStateSchema.nullable(),
  lastScanAt: z.string().nullable(),
  defaultBranchScan: z.object({ status: ScanStateSchema, createdAt: z.string() }).nullable().optional(),
  open: RepoOpenSchema,
  removedAt: z.string().nullable().optional(),
});

export const RepoListSchema = z.object({ repos: z.array(RepoSchema) });

export const RepoListQuerySchema = z.object({ removed: z.enum(["true", "false"]).optional() });

// -----
// A branch with its own history. latestCommit is the commit of
// its newest succeeded scan: the commit to ask the verdict about.
// fullScanId is the latest full Scan: the newest Scan of the
// branch that weighs in a Verdict, the one "not in the latest
// full scan" is measured against. null when no Scan of the
// branch weighs. Optional so an older engine still parses.
// -----
export const RepoBranchSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  isDefault: z.boolean(),
  open: RepoOpenSchema,
  latestScanId: z.string().nullable(),
  latestCommit: z.string().nullable(),
  latestScanAt: z.string().nullable(),
  fullScanId: z.string().nullable().optional(),
});

export const RepoBranchListSchema = z.object({ branches: z.array(RepoBranchSchema) });

export const RepoDetailSchema = RepoSchema.extend({
  history: z.array(ScanStatusSchema),
  branches: z.array(RepoBranchSchema),
});

export const RepoParamSchema = z.object({ repoId: z.uuid() });

// -----
// scanId is the Scan that last saw the problem and firstSeenScanId
// the one that first saw it. unchecked is true when the branch's
// latest full Scan (its newest Scan that weighs in a Verdict) did
// not see it. checkedNotFound is true when, besides that, the
// latest full Scan's check looked at it again and answered that
// it is gone; it changes no state and no Verdict. scansDisagree
// is true when that latest full Scan read the same commit as a
// Scan that saw the problem. Absent from an older engine.
// -----
export const RepoFindingSchema = FindingSchema.extend({
  state: z.enum(REPO_FINDING_STATE_VALUES),
  unchecked: z.boolean(),
  checkedNotFound: z.boolean().optional(),
  scansDisagree: z.boolean().optional(),
  firstSeenScanId: z.string(),
  fixedInScanId: z.string().nullable(),
  possibleDuplicateOf: z.string().nullable(),
});

export const RepoFindingsQuerySchema = z.object({
  branch: z.string().min(1).optional(),
  state: z.enum(REPO_FINDING_STATE_VALUES).optional(),
  severity: z.enum(FINDING_SEVERITY_VALUES).optional(),
  triage: z.enum(FINDING_TRIAGE_STATUS_VALUES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().regex(/^\d+$/).optional(),
});

export const RepoFindingListSchema = z.object({
  findings: z.array(RepoFindingSchema),
  nextCursor: z.string().nullable(),
});

// -----
// GET /scans/:scanId/diff. Compared with the previous succeeded
// scan of the same Skill and branch. fixed are problems the agent
// checked and found gone (a full scan closes none of them);
// notRechecked are ones that vanished without that evidence.
// sameCommit is true when a full scan and the one it is compared
// with read the same commit. Absent from an older engine.
// -----
export const DiffEntrySchema = z.object({
  fingerprint: z.string(),
  status: z.enum(FINDING_STATUS_VALUES),
  severity: z.enum(FINDING_SEVERITY_VALUES).nullable(),
  title: z.string(),
  class: z.string(),
  file: z.string().nullable(),
  line: z.number().int().nullable(),
});

export const FixCheckEntrySchema = DiffEntrySchema.extend({
  answer: z.enum(FIX_CHECK_ANSWER_VALUES),
  fix: z.object({ file: z.string(), line: z.number().int().positive() }).optional(),
  reason: z.string().optional(),
});

export const ScanFixCheckSchema = z.object({
  firstScanId: z.string(),
  foundAgain: z.array(DiffEntrySchema),
  notFound: z.array(DiffEntrySchema),
  notRechecked: z.array(DiffEntrySchema),
  answers: z.array(FixCheckEntrySchema).optional(),
});

export const ScanDiffSchema = z.object({
  scanId: z.string(),
  previousScanId: z.string().nullable(),
  sameCommit: z.boolean().optional(),
  new: z.array(DiffEntrySchema),
  stillOpen: z.array(DiffEntrySchema),
  regressed: z.array(DiffEntrySchema),
  fixed: z.array(DiffEntrySchema),
  notRechecked: z.array(DiffEntrySchema),
  fixCheck: ScanFixCheckSchema.optional(),
});

export const ScanListQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  repoId: z.uuid().optional(),
  status: ScanStateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type ScanListQuery = z.infer<typeof ScanListQuerySchema>;
export type RepoOpen = z.infer<typeof RepoOpenSchema>;
export type Repo = z.infer<typeof RepoSchema>;
export type RepoList = z.infer<typeof RepoListSchema>;
export type RepoListQuery = z.infer<typeof RepoListQuerySchema>;
export type RepoBranch = z.infer<typeof RepoBranchSchema>;
export type RepoBranchList = z.infer<typeof RepoBranchListSchema>;
export type RepoDetail = z.infer<typeof RepoDetailSchema>;
export type AttackPathStep = z.infer<typeof AttackPathStepSchema>;
export type RepoFinding = z.infer<typeof RepoFindingSchema>;
export type RepoFindingsQuery = z.infer<typeof RepoFindingsQuerySchema>;
export type RepoFindingList = z.infer<typeof RepoFindingListSchema>;
export type DiffEntry = z.infer<typeof DiffEntrySchema>;
export type FixCheckEntry = z.infer<typeof FixCheckEntrySchema>;
export type ScanFixCheck = z.infer<typeof ScanFixCheckSchema>;
export type ScanDiff = z.infer<typeof ScanDiffSchema>;
