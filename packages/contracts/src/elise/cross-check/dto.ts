import { z } from "zod";
import {
  CROSS_CHECK_CITATIONS_MAX,
  CROSS_CHECK_FILE_MAX,
  CROSS_CHECK_JOB_FINDINGS_PER_REPO,
  CROSS_CHECK_MAX_BUDGET_USD,
  CROSS_CHECK_NOTE_MAX,
  CROSS_CHECK_REPOS_MAX,
  CROSS_CHECK_VERDICTS_MAX,
} from "../constants";
import { CROSS_CHECK_OUTCOME_VALUES, CROSS_CHECK_VERDICT_VALUES, FINDING_SEVERITY_VALUES } from "../enums";

// -----
// A Cross-check verdict is a hint (ADR 0038): it never changes a
// Finding, a decision, the Verdict or --fail-on. A Finding is known
// by its Repo and fingerprint, as for a decision.
// -----
export const CrossCheckCitationSchema = z.object({
  repoId: z.uuid(),
  file: z.string().min(1).max(CROSS_CHECK_FILE_MAX),
  line: z.number().int().min(1),
});

// -----
// The commit of one Repo the check read, on the Branch it read.
// -----
export const CrossCheckCommitSchema = z.object({
  repoId: z.uuid(),
  branch: z.string().min(1),
  commit: z.string().min(1),
});

// -----
// One judged Finding in the Runner's result. A verdict other than
// unverified with no citation is stored as unverified.
// -----
export const CrossCheckResultVerdictSchema = z.object({
  repoId: z.uuid(),
  fingerprint: z.string().min(1),
  verdict: z.enum(CROSS_CHECK_VERDICT_VALUES),
  citations: z.array(CrossCheckCitationSchema).max(CROSS_CHECK_CITATIONS_MAX).default([]),
  note: z.string().max(CROSS_CHECK_NOTE_MAX).nullish(),
});

// -----
// What the Runner sends when a Cross-check run ends. repos holds the
// commit of each Repo of the Project it read. A failed or stopped run
// writes and changes nothing, whatever verdicts it carries.
// -----
export const SaveCrossCheckResultBodySchema = z.object({
  outcome: z.enum(CROSS_CHECK_OUTCOME_VALUES),
  repos: z.array(CrossCheckCommitSchema).max(CROSS_CHECK_REPOS_MAX).default([]),
  verdicts: z.array(CrossCheckResultVerdictSchema).max(CROSS_CHECK_VERDICTS_MAX).default([]),
});

export const CrossCheckParamSchema = z.object({
  projectId: z.uuid(),
});

// -----
// stored counts the verdicts written, downgraded the ones of those
// stored as unverified for lack of a citation. recorded is false for
// a failed or stopped run.
// -----
export const CrossCheckResultSavedSchema = z.object({
  recorded: z.boolean(),
  stored: z.number().int(),
  downgraded: z.number().int(),
});

// -----
// The verdict as a Finding read shows it. outOfDate is true when a
// Branch the verdict read has a newer Scan than the stored commit;
// the verdict stays and is never re-run by that. Only a login with
// the Dashboard Power gets it.
// -----
export const CrossCheckVerdictSchema = z.object({
  verdict: z.enum(CROSS_CHECK_VERDICT_VALUES),
  citations: z.array(CrossCheckCitationSchema),
  note: z.string().nullable(),
  commits: z.array(CrossCheckCommitSchema),
  outOfDate: z.boolean(),
  judgedAt: z.iso.datetime(),
});

// -----
// A request to start a Cross-check for the Project in the path, on
// one of the person's Runners. The Runner must list cross_check in
// its claim sources, or the request is refused with a reason that
// tells the person to update it. max_budget_usd is the spend limit
// of the run on the person's own Claude.
// -----
export const StartCrossCheckBodySchema = z.object({
  runner_id: z.uuid(),
  max_budget_usd: z.number().positive().max(CROSS_CHECK_MAX_BUDGET_USD).optional(),
});

// -----
// jobId names the Runner job, the handle the Runner claims it by.
// -----
export const CrossCheckStartedSchema = z.object({
  jobId: z.string(),
  projectId: z.uuid(),
  repos: z.number().int(),
});

// -----
// One open Finding handed to the Runner, in the words the Scan
// wrote. The text is opened for the Runner and sealed again at
// rest (ADR 0018). The fingerprint is the key a verdict answers
// with.
// -----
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

// -----
// One Repo of the Project: repo is the name or URL the Runner
// finds the checkout by, role the label the person gave it (null
// when none), findings its open Findings, worst first, at most
// CROSS_CHECK_JOB_FINDINGS_PER_REPO.
// -----
export const CrossCheckJobRepoSchema = z.object({
  repoId: z.uuid(),
  repo: z.string(),
  provider: z.string(),
  role: z.string().nullable(),
  findings: z.array(CrossCheckJobFindingSchema).max(CROSS_CHECK_JOB_FINDINGS_PER_REPO),
});

// -----
// What a Runner gets when it claims a Cross-check (POST
// /runners/cross-checks/claim, data is null when none waits). The
// Runner checks that every Repo is on its computer, runs the
// agent, and sends the result to POST
// /runners/cross-checks/:projectId/result with the commit of each
// Repo it read. An older Runner never claims one.
// -----
export const CrossCheckJobSchema = z.object({
  kind: z.literal("cross_check"),
  jobId: z.string(),
  projectId: z.uuid(),
  projectName: z.string(),
  repos: z.array(CrossCheckJobRepoSchema).min(2).max(CROSS_CHECK_REPOS_MAX),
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
export type CrossCheckResultVerdict = z.infer<typeof CrossCheckResultVerdictSchema>;
export type SaveCrossCheckResultBody = z.input<typeof SaveCrossCheckResultBodySchema>;
export type CrossCheckResult = z.infer<typeof SaveCrossCheckResultBodySchema>;
export type CrossCheckParam = z.infer<typeof CrossCheckParamSchema>;
export type CrossCheckResultSaved = z.infer<typeof CrossCheckResultSavedSchema>;
export type CrossCheckVerdict = z.infer<typeof CrossCheckVerdictSchema>;
