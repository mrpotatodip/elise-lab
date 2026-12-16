import { z } from "zod";
import {
  HANDOVER_FILE_MAX,
  HANDOVER_FILE_NAME_PATTERN,
  HANDOVER_FILES_MAX,
  RUNNER_JOB_ERROR_MAX,
  RUNNER_JOB_FILE_MAX,
  RUNNER_JOB_LOG_MAX,
  RUNNER_JOB_PHASE_AGENT_RUNS_MAX,
  RUNNER_JOB_SOURCE_NAME_MAX,
  RUNNER_JOB_SOURCES_MAX,
  RUNNER_LOGIN_DEVICE_CODE_MAX,
  RUNNER_LOGIN_FIELD_MAX,
  RUNNER_LOGIN_USER_CODE_MAX,
  RUNNER_NAME_MAX,
  RUNNER_PAIRING_CODE_MAX,
} from "../constants";
import { CliAccessGrantableScopeSchema, CliAccessGrantSchema } from "../cli-access";
import { RUNNER_JOB_PHASE_VALUES, RUNNER_JOB_STATE_VALUES, type RunnerJobSourceValue } from "../enums";
import { SCAN_PROFILES, ScanSpendSchema } from "../scan/dto";
import { SCAN_SCOPE_PATHS_MAX } from "../scan/scope-paths";

export const RunnerIdSchema = z.uuid();

export const CreateRunnerBodySchema = z.object({
  name: z.string().trim().min(1).max(RUNNER_NAME_MAX),
});

export const EnrollRunnerBodySchema = z.object({
  code: z.string().trim().min(1).max(RUNNER_PAIRING_CODE_MAX),
});

export const CreatedRunnerSchema = z.object({
  id: RunnerIdSchema,
  name: z.string(),
  pairingCode: z.string(),
  expiresAt: z.iso.datetime(),
});

export const RunnerIdentitySchema = z.object({
  runnerId: RunnerIdSchema,
  name: z.string(),
  accountId: z.uuid(),
  accountName: z.string(),
});

export const EnrolledRunnerSchema = RunnerIdentitySchema.extend({
  token: z.string(),
});

export const RunnerDisconnectedSchema = z.object({
  disconnected: z.literal(true),
});

export const RunnerParamSchema = z.object({
  runnerId: RunnerIdSchema,
});

// -----
// waiting: a pairing code was made and has not been used or expired.
// expired: the code ran out before the computer paired.
// connected: a computer paired and has not been removed.
// A removed Runner is not listed.
// -----
export const RunnerStateSchema = z.enum(["waiting", "expired", "connected"]);

export const RunnerSchema = z.object({
  id: RunnerIdSchema,
  name: z.string(),
  state: RunnerStateSchema,
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
  pairedAt: z.iso.datetime().nullable(),
  lastSeenAt: z.iso.datetime().nullable(),
  createdByName: z.string().nullable().optional(),
  mine: z.boolean().optional(),
});

export const RunnersSchema = z.array(RunnerSchema);

export const RunnerRemovedSchema = z.object({
  removed: z.literal(true),
});

// -----
// A Scan for a Runner to run. The Runner clones repo at ref (the
// default branch when null), puts priorsJson in prior-findings.json
// when it is not empty (the Worker now always sends ""), and gives
// the agent the prompt. The Worker
// builds the prompt, so the audit's words stay in one place.
// profile and profileCapUsd are the Scan's profile and the Scan's
// spend limit, for a Runner that runs the full Skill. Both are
// optional: an old Worker sends neither, and an old app ignores them.
// maxBudgetUsd carries the same limit, and the Runner takes no credit.
// phasePrompts are the four Phase prompts in order, each with its Phase
// name, built for a Runner's place when the job is claimed. An app that
// knows Phases runs them one after the other; an older app ignores the
// field and runs prompt. Optional: an older Worker sends none, and then
// a newer app runs prompt.
// -----
export const RunnerPhasePromptSchema = z.object({
  phase: z.enum(RUNNER_JOB_PHASE_VALUES),
  prompt: z.string(),
});

// -----
// What a job reads. git: clone repo at ref. archive: download the
// uploaded zip with this id, which the Worker serves only to the
// Runner that claimed the job. A job without a source is git: an
// older Worker sends none. An archive job goes only to a Runner
// whose claim listed archive in its sources.
// -----
export const RunnerJobSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("git" satisfies RunnerJobSourceValue) }),
  z.object({ kind: z.literal("archive" satisfies RunnerJobSourceValue), archiveId: z.uuid() }),
]);

// -----
// What a Runner sends when it asks for a job: the job sources it
// can read. An older Runner sends no body, which reads as git
// only. A name this Worker does not know is ignored, not refused,
// so a newer Runner still gets its jobs. With scanId the Runner
// asks for that Scan's job only and never gets another.
// -----
export const RunnerClaimBodySchema = z.object({
  sources: z.array(z.string().max(RUNNER_JOB_SOURCE_NAME_MAX)).max(RUNNER_JOB_SOURCES_MAX).optional(),
  scanId: z
    .string()
    .regex(/^[\w-]{1,100}$/)
    .optional(),
  // -----
  // True from a Runner that can use the model in the person's own
  // Claude Code settings: only such a Runner is sent a job with no
  // model. An older Runner sends nothing and gets a default model.
  // -----
  ownModel: z.boolean().optional(),
});

// -----
// A hand-over file: a JSON file the engine puts in the agent's output
// directory before the Scan starts (the cloud container and a Runner
// alike). name is a plain file name, content its text. The format is
// generic on purpose: the decided problems of a Branch are one such
// file, and any later hand-over is another entry. A Runner writes each
// entry to out/<name>; an older app ignores the field and the agent
// finds no file, which every prompt that mentions one allows for. In
// the cloud container the engine writes the same entries to the output
// directory before the first Phase. No entry means nothing to hand
// over and an unchanged prompt.
// decided-problems.json is { problems: [{ fingerprint, title, class,
// file, status }] }: the Branch's false positives, accepted risks and
// duplicates, worst first, capped at DECIDED_PROBLEMS_LIMIT, with no
// decision note.
// -----
export const HandoverFileSchema = z.object({
  name: z.string().regex(HANDOVER_FILE_NAME_PATTERN),
  content: z.string().max(HANDOVER_FILE_MAX),
});

export const RunnerJobSchema = z.object({
  scanId: z.string(),
  repo: z.string(),
  source: RunnerJobSourceSchema.optional(),
  ref: z.string().nullable(),
  skill: z.string(),
  // -----
  // Absent: no model was named, so the Runner uses the person's own.
  // Sent that way only to a claim that said ownModel.
  // -----
  model: z.string().optional(),
  effort: z.string(),
  profile: z.enum(SCAN_PROFILES).optional(),
  profileCapUsd: z.number().positive().optional(),
  maxBudgetUsd: z.number().positive(),
  scopePaths: z.array(z.string()).max(SCAN_SCOPE_PATHS_MAX).optional(),
  prompt: z.string(),
  phasePrompts: z.array(RunnerPhasePromptSchema).optional(),
  handoverFiles: z.array(HandoverFileSchema).max(HANDOVER_FILES_MAX).optional(),
  priorsJson: z.string(),
  // -----
  // Set only on a Resumed Scan (ADR 0016): resume is true and
  // resumesScanId is the earlier Scan's ID. The Runner reuses the
  // work folder of that Scan. An older Runner ignores both and
  // sees a normal job, and only the Runner that ran the earlier
  // Scan is ever handed one.
  // -----
  resume: z.boolean().optional(),
  resumesScanId: z.string().optional(),
  // -----
  // The Scans in the chain, nearest first, starting with
  // resumesScanId. The kept folder is named for the last attempt
  // that took it over, so the Runner uses the first one it finds.
  // Absent from an older engine: the Runner then tries only
  // resumesScanId.
  // -----
  earlierScanIds: z.array(z.string()).optional(),
});

export const RunnerPhaseAgentRunsSchema = z.object({
  phase: z.enum(RUNNER_JOB_PHASE_VALUES),
  agentRuns: z.array(ScanSpendSchema).max(RUNNER_JOB_PHASE_AGENT_RUNS_MAX),
});

// -----
// What the Runner reports when the agent ends. checkout is what git
// said about the clone: the commit, the branch HEAD was on, and
// whether the ref was fetched as a branch or as something else.
// files holds the deliverables by name; agentLog is the agent's
// own final JSON report. usage is what each Agent run spent; the
// engine reads it before the log, which an older Runner sends
// alone. A report for an Ended Scan may carry usage, and nothing
// else of it is kept (ADR 0021), but for model: the exact ID Claude
// Code reported, which a Resumed Scan keeps. The engine drops one
// that is not a ScanModelIdSchema and keeps the report.
// -----
export const RunnerJobResultBodySchema = z.object({
  state: z.enum(["succeeded", "failed"]),
  model: z.string().optional(),
  error: z.string().max(RUNNER_JOB_ERROR_MAX).nullable().optional(),
  checkout: z
    .object({
      commitSha: z.string().nullable(),
      headBranch: z.string().nullable(),
      kind: z.enum(["branch", "other"]).nullable(),
    })
    .nullable()
    .optional(),
  agentLog: z.string().max(RUNNER_JOB_LOG_MAX).nullable().optional(),
  usage: z.array(RunnerPhaseAgentRunsSchema).max(RUNNER_JOB_PHASE_VALUES.length).optional(),
  files: z.record(z.string().regex(/^[\w.-]{1,80}$/), z.string().max(RUNNER_JOB_FILE_MAX)).optional(),
});

export const RunnerJobParamSchema = z.object({
  scanId: z.string().regex(/^[\w-]{1,100}$/),
});

export const RunnerJobReportedSchema = z.object({
  accepted: z.literal(true),
  spendOnly: z.literal(true).optional(),
});

export const RunnerJobStateSchema = z.object({
  state: z.enum(RUNNER_JOB_STATE_VALUES),
});

export const StartRunnerLoginBodySchema = z.object({
  name: z.string().trim().min(1).max(RUNNER_NAME_MAX),
  os: z.string().trim().min(1).max(RUNNER_LOGIN_FIELD_MAX),
  cpu: z.string().trim().min(1).max(RUNNER_LOGIN_FIELD_MAX),
  version: z.string().trim().min(1).max(RUNNER_LOGIN_FIELD_MAX),
});

export const StartedRunnerLoginSchema = z.object({
  userCode: z.string(),
  verificationUrl: z.url(),
  deviceCode: z.string(),
  expiresAt: z.iso.datetime(),
});

// -----
// The two choices of the approval page. runScans: connect this
// computer as a Runner (the default, so an older dashboard that
// sends neither field changes nothing). cliScope: also give the
// Elise CLI access to the Account with this scope, or null for none.
// At least one must be chosen: the engine answers 400 otherwise.
// The approver's Role must hold the Power for each choice: the
// Runner Power for runScans, and for a scope the Dashboard Power
// (the Summary Power is enough for read, so a Watcher gets read at
// most). The name labels the Runner and the CLI access alike.
// mayRecordDecisions: let that CLI access record decisions on
// Findings and dismiss a Signal. Off unless chosen, and it means
// nothing with scope read or no CLI access.
// -----
export const ApproveRunnerLoginBodySchema = z.object({
  userCode: z.string().trim().min(1).max(RUNNER_LOGIN_USER_CODE_MAX),
  name: z.string().trim().min(1).max(RUNNER_NAME_MAX),
  runScans: z.boolean().default(true),
  cliScope: CliAccessGrantableScopeSchema.nullable().default(null),
  mayRecordDecisions: z.boolean().default(false),
});

// -----
// runnerId is null when the approval did not connect a Runner.
// -----
export const ApprovedRunnerLoginSchema = z.object({
  approved: z.literal(true),
  runnerId: RunnerIdSchema.nullable(),
  cliScope: CliAccessGrantableScopeSchema.nullable(),
});

export const RunnerLoginLookupQuerySchema = z.object({
  code: z.string().trim().min(1).max(RUNNER_LOGIN_USER_CODE_MAX),
});

export const PendingRunnerLoginSchema = z.object({
  suggestedName: z.string(),
  os: z.string(),
  cpu: z.string(),
  version: z.string(),
  requestIp: z.string(),
  expiresAt: z.iso.datetime(),
});

export const CheckRunnerLoginBodySchema = z.object({
  deviceCode: z.string().trim().min(1).max(RUNNER_LOGIN_DEVICE_CODE_MAX),
});

// -----
// An approved check carries what the approval chose, collected once.
// accountId and accountName are always there. runnerId, name and
// token (the Runner token) are there when the approval connected a
// Runner, which is every approval an older dashboard made. cliAccess
// is there when it gave CLI access.
// -----
export const ApprovedRunnerLoginCheckSchema = z.object({
  status: z.literal("approved"),
  accountId: z.uuid(),
  accountName: z.string(),
  runnerId: RunnerIdSchema.optional(),
  name: z.string().optional(),
  token: z.string().optional(),
  cliAccess: CliAccessGrantSchema.optional(),
});

export const RunnerLoginCheckSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending") }),
  ApprovedRunnerLoginCheckSchema,
  z.object({ status: z.literal("denied") }),
  z.object({ status: z.literal("expired") }),
  z.object({ status: z.literal("slow_down"), interval: z.number().int().positive() }),
]);

export const DenyRunnerLoginBodySchema = z.object({
  userCode: z.string().trim().min(1).max(RUNNER_LOGIN_USER_CODE_MAX),
});

export const DeniedRunnerLoginSchema = z.object({
  denied: z.literal(true),
});

export type CreateRunnerBody = z.infer<typeof CreateRunnerBodySchema>;
export type EnrollRunnerBody = z.infer<typeof EnrollRunnerBodySchema>;
export type CreatedRunner = z.infer<typeof CreatedRunnerSchema>;
export type RunnerIdentity = z.infer<typeof RunnerIdentitySchema>;
export type EnrolledRunner = z.infer<typeof EnrolledRunnerSchema>;
export type RunnerState = z.infer<typeof RunnerStateSchema>;
export type Runner = z.infer<typeof RunnerSchema>;
export type Runners = z.infer<typeof RunnersSchema>;
export type RunnerPhasePrompt = z.infer<typeof RunnerPhasePromptSchema>;
export type RunnerPhaseAgentRuns = z.infer<typeof RunnerPhaseAgentRunsSchema>;
export type RunnerJobSource = z.infer<typeof RunnerJobSourceSchema>;
export type RunnerJob = z.infer<typeof RunnerJobSchema>;
export type HandoverFile = z.infer<typeof HandoverFileSchema>;
export type RunnerClaimBody = z.infer<typeof RunnerClaimBodySchema>;
export type RunnerJobState = z.infer<typeof RunnerJobStateSchema>;
export type RunnerJobResultBody = z.infer<typeof RunnerJobResultBodySchema>;
export type RunnerJobReported = z.infer<typeof RunnerJobReportedSchema>;
export type StartRunnerLoginBody = z.infer<typeof StartRunnerLoginBodySchema>;
export type StartedRunnerLogin = z.infer<typeof StartedRunnerLoginSchema>;
export type ApproveRunnerLoginBody = z.infer<typeof ApproveRunnerLoginBodySchema>;
export type ApprovedRunnerLogin = z.infer<typeof ApprovedRunnerLoginSchema>;
export type RunnerLoginLookupQuery = z.infer<typeof RunnerLoginLookupQuerySchema>;
export type PendingRunnerLogin = z.infer<typeof PendingRunnerLoginSchema>;
export type CheckRunnerLoginBody = z.infer<typeof CheckRunnerLoginBodySchema>;
export type ApprovedRunnerLoginCheck = z.infer<typeof ApprovedRunnerLoginCheckSchema>;
export type RunnerLoginCheck = z.infer<typeof RunnerLoginCheckSchema>;
export type DenyRunnerLoginBody = z.infer<typeof DenyRunnerLoginBodySchema>;
export type DeniedRunnerLogin = z.infer<typeof DeniedRunnerLoginSchema>;
