import { z } from "zod";
import {
  CROSS_CHECK_CITATIONS_MAX,
  CROSS_CHECK_FILE_MAX,
  CROSS_CHECK_JOB_FINDINGS_PER_REPO,
  CROSS_CHECK_MAX_BUDGET_USD,
  CROSS_CHECK_MIN_REPOS,
  CROSS_CHECK_NOTE_MAX,
  CROSS_CHECK_REASON_MAX,
  CROSS_CHECK_REPOS_MAX,
  CROSS_CHECK_VERDICTS_MAX,
} from "../constants";
import {
  CROSS_CHECK_OUT_OF_DATE_REASON_VALUES,
  CROSS_CHECK_OUTCOME_VALUES,
  CROSS_CHECK_VERDICT_VALUES,
  FINDING_SEVERITY_VALUES,
  RUNNER_JOB_STATE_VALUES,
} from "../enums";

export const CrossCheckCitationSchema = z.object({
  repoId: z.uuid(),
  file: z.string().min(1).max(CROSS_CHECK_FILE_MAX),
  line: z.number().int().min(1),
});

export const CrossCheckCommitSchema = z.object({
  repoId: z.uuid(),
  branch: z.string().min(1),
  commit: z.string().min(1),
});

export const CrossCheckResultVerdictSchema = z.object({
  repoId: z.uuid(),
  fingerprint: z.string().min(1),
  verdict: z.enum(CROSS_CHECK_VERDICT_VALUES),
  citations: z.array(CrossCheckCitationSchema).max(CROSS_CHECK_CITATIONS_MAX).default([]),
  note: z.string().max(CROSS_CHECK_NOTE_MAX).nullish(),
});

export const SaveCrossCheckResultBodySchema = z.object({
  jobId: z.string().min(1),
  outcome: z.enum(CROSS_CHECK_OUTCOME_VALUES),
  repos: z.array(CrossCheckCommitSchema).max(CROSS_CHECK_REPOS_MAX).default([]),
  verdicts: z.array(CrossCheckResultVerdictSchema).max(CROSS_CHECK_VERDICTS_MAX).default([]),
  reason: z.string().max(CROSS_CHECK_REASON_MAX).nullish(),
});

export const CrossCheckResultSchema = SaveCrossCheckResultBodySchema;

export const CrossCheckResultSavedSchema = z.object({
  recorded: z.boolean(),
  stored: z.number().int(),
  downgraded: z.number().int(),
  dropped: z.number().int(),
});

export const CrossCheckRepoNameSchema = z.object({
  repoId: z.uuid(),
  repo: z.string(),
});

export const CrossCheckVerdictSchema = z.object({
  verdict: z.enum(CROSS_CHECK_VERDICT_VALUES),
  citations: z.array(CrossCheckCitationSchema),
  note: z.string().nullable(),
  commits: z.array(CrossCheckCommitSchema),
  repos: z.array(CrossCheckRepoNameSchema).optional(),
  outOfDate: z.boolean(),
  outOfDateReason: z.enum(CROSS_CHECK_OUT_OF_DATE_REASON_VALUES).nullable().optional(),
  judgedAt: z.iso.datetime(),
});

export const CrossCheckRunSchema = z.object({
  state: z.enum(RUNNER_JOB_STATE_VALUES),
  reason: z.string().nullable(),
  at: z.iso.datetime(),
});

export const StartCrossCheckBodySchema = z.object({
  runner_id: z.uuid(),
  max_budget_usd: z.number().positive().max(CROSS_CHECK_MAX_BUDGET_USD).optional(),
});

export const CrossCheckStartedSchema = z.object({
  jobId: z.string(),
  projectId: z.uuid(),
  repos: z.number().int(),
});

export const CrossCheckJobFindingSchema = z.object({
  fingerprint: z.string(),
  findingId: z.string(),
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
});

export const CrossCheckJobRepoSchema = z.object({
  repoId: z.uuid(),
  repo: z.string(),
  provider: z.string(),
  role: z.string().nullable(),
  findings: z.array(CrossCheckJobFindingSchema).max(CROSS_CHECK_JOB_FINDINGS_PER_REPO),
  truncated: z.boolean().default(false),
});

export const CrossCheckJobSchema = z.object({
  kind: z.literal("cross_check"),
  jobId: z.string(),
  projectId: z.uuid(),
  projectName: z.string(),
  repos: z.array(CrossCheckJobRepoSchema).min(CROSS_CHECK_MIN_REPOS).max(CROSS_CHECK_REPOS_MAX),
  model: z.string(),
  effort: z.string(),
  maxBudgetUsd: z.number().positive(),
});

export type StartCrossCheckBody = z.infer<typeof StartCrossCheckBodySchema>;
export type CrossCheckStarted = z.infer<typeof CrossCheckStartedSchema>;
export type CrossCheckJobFinding = z.infer<typeof CrossCheckJobFindingSchema>;
export type CrossCheckJobRepo = z.infer<typeof CrossCheckJobRepoSchema>;
export type CrossCheckJob = z.infer<typeof CrossCheckJobSchema>;
export type CrossCheckCitation = z.infer<typeof CrossCheckCitationSchema>;
export type CrossCheckCommit = z.infer<typeof CrossCheckCommitSchema>;
export type CrossCheckRepoName = z.infer<typeof CrossCheckRepoNameSchema>;
export type CrossCheckResultVerdict = z.infer<typeof CrossCheckResultVerdictSchema>;
export type SaveCrossCheckResultBody = z.input<typeof SaveCrossCheckResultBodySchema>;
export type CrossCheckResult = z.infer<typeof CrossCheckResultSchema>;
export type CrossCheckRun = z.infer<typeof CrossCheckRunSchema>;
export type CrossCheckResultSaved = z.infer<typeof CrossCheckResultSavedSchema>;
export type CrossCheckVerdict = z.infer<typeof CrossCheckVerdictSchema>;
