import { z } from "zod";
import {
  CROSS_CHECK_CITATIONS_MAX,
  CROSS_CHECK_FILE_MAX,
  CROSS_CHECK_NOTE_MAX,
  CROSS_CHECK_REPOS_MAX,
  CROSS_CHECK_VERDICTS_MAX,
} from "../constants";
import { CROSS_CHECK_OUTCOME_VALUES, CROSS_CHECK_VERDICT_VALUES } from "../enums";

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

export type CrossCheckCitation = z.infer<typeof CrossCheckCitationSchema>;
export type CrossCheckCommit = z.infer<typeof CrossCheckCommitSchema>;
export type CrossCheckResultVerdict = z.infer<typeof CrossCheckResultVerdictSchema>;
export type SaveCrossCheckResultBody = z.input<typeof SaveCrossCheckResultBodySchema>;
export type CrossCheckResult = z.infer<typeof SaveCrossCheckResultBodySchema>;
export type CrossCheckParam = z.infer<typeof CrossCheckParamSchema>;
export type CrossCheckResultSaved = z.infer<typeof CrossCheckResultSavedSchema>;
export type CrossCheckVerdict = z.infer<typeof CrossCheckVerdictSchema>;
