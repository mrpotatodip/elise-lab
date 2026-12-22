import { Effect } from "effect";
import {
  ScanModelIdSchema,
  type RunnerJob,
  type RunnerJobReported,
  type RunnerJobResultBody,
  type RunnerJobState,
} from "@repo/contracts/elise";
import { SCAN_KEPT_FILES } from "#/constants";
import type { DbConnectType } from "#/lib/db-connection";
import { NotFound, toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import type { ScanFiles } from "#/lib/scan-file-types";
import { ScanOptionsSchema, type ScanOptions } from "#/schemas";
import { normalizeBranchName } from "#/modules/branches";
import { scanHandoverFilesSvc } from "#/modules/decided-problems";
import { checkedStatusesFilesSvc } from "#/modules/checked-statuses";
import { previousMapFilesSvc, type PreviousMapStore } from "#/modules/previous-map";
import {
  SCAN_PHASES_ORDER,
  buildPhasePrompt,
  parseAgentPhases,
  parseAgentUsage,
  usageOfAgentRuns,
} from "#/modules/scan-phases";
import { neonScanRepo } from "#/modules/scan-ledger";
import {
  RUNNER_FIX_CHECK_UNSUPPORTED,
  RUNNER_JOB_ARCHIVE_REMOVED,
  RUNNER_JOB_BAD_OPTIONS,
  RUNNER_JOB_NO_REPORT,
  RUNNER_JOB_NOT_FOUND,
  RUNNER_JOB_NOT_TOLD,
  RUNNER_JOB_UNREADABLE,
  RUNNER_PROMPT_PLACE,
} from "#/modules/runners/constants";
import { CANNOT_READ, openJobText, sealerEffect, unsealerEffect, type Sealer } from "#/modules/sealed-data";
import {
  claimRunnerJobEffect,
  markVerifyOnlyEffect,
  earlierScanIdsEffect,
  readRunnerJobEffect,
  recordRunnerSourcesEffect,
  releaseRunnerJobEffect,
  reportRunnerJobEffect,
  saveRunnerJobOptionsEffect,
  saveScanModelEffect,
} from "#/modules/runners/queries";
import { archiveKeyEffect, scanArchiveOfEffect } from "#/modules/archives/queries";
import type { NextJobClaim, RunnerMailbox } from "#/modules/runners/types";
import { claimSourcesOf } from "#/modules/runners/utils";
import { sourceProviderOf } from "#/providers/registry";
import { jobTakenSvc, tellRunnerSvc } from "./mailbox-svc";

const UPLOAD_BRANCH = sourceProviderOf("upload").fixedBranch;

export const claimJobSvc = (
  db: DbConnectType,
  mailbox: RunnerMailbox,
  runnerId: string,
  reported?: readonly string[],
  previousMaps?: PreviousMapStore,
  masterKey?: string,
  onlyScanId?: string,
  ownModel = false,
): Effect.Effect<RunnerJob | null, DbError | ExternalError> =>
  Effect.gen(function* () {
    const sources = claimSourcesOf(reported);
    yield* recordRunnerSourcesEffect(db, runnerId, sources);
    const readsArchive = sources.includes("archive");
    return yield* claimNextJob({
      db,
      mailbox,
      runnerId,
      readsArchive,
      readsTanstack: sources.includes("tanstack"),
      readsOwnModel: ownModel,
      verifiesFixes: sources.includes("verify_fix"),
      previousMaps,
      masterKey,
      onlyScanId,
    });
  });

const settleJobModel = (
  db: DbConnectType,
  sealer: Sealer,
  scanId: string,
  options: ScanOptions,
  model: string,
): Effect.Effect<void, DbError | ExternalError> =>
  Effect.tryPromise({
    try: () => sealer.text(JSON.stringify({ ...options, model, ownModel: false })),
    catch: toExternalError,
  }).pipe(Effect.flatMap((optionsJson) => saveRunnerJobOptionsEffect(db, scanId, optionsJson)));

const jobOptionsOf = (optionsJson: string) =>
  Effect.try(() => ScanOptionsSchema.parse(JSON.parse(optionsJson))).pipe(Effect.option);

const recordReportedModel = (
  db: DbConnectType,
  sealer: Sealer,
  job: { scanId: string; tenantId: string; optionsJson: string },
  reported: string | undefined,
): Effect.Effect<void, DbError | ExternalError> =>
  Effect.gen(function* () {
    const model = ScanModelIdSchema.safeParse(reported);
    if (!model.success) return;
    yield* saveScanModelEffect(db, job.tenantId, job.scanId, model.data);
    const options = yield* jobOptionsOf(yield* Effect.promise(() => sealer.open.text(job.optionsJson)));
    if (options._tag === "Some") yield* settleJobModel(db, sealer, job.scanId, options.value, model.data);
  });

const requeueJob = (db: DbConnectType, mailbox: RunnerMailbox, scanId: string): Effect.Effect<void, DbError> =>
  releaseRunnerJobEffect(db, scanId).pipe(
    Effect.andThen(tellRunnerSvc(db, mailbox, { scanId, untoldError: RUNNER_JOB_NOT_TOLD, requeued: true })),
  );

const failClaimed = (
  db: DbConnectType,
  sealer: Sealer,
  runnerId: string,
  scanId: string,
  error: string,
  now: Date,
): Effect.Effect<boolean, DbError | ExternalError> =>
  Effect.gen(function* () {
    const sealed = yield* Effect.tryPromise({
      try: async () => ({ error: await sealer.text(error), filesJson: await sealer.text("{}") }),
      catch: toExternalError,
    });
    return yield* reportRunnerJobEffect(db, {
      scanId,
      runnerId,
      state: "failed",
      error: sealed.error,
      commitSha: null,
      branch: null,
      usageJson: null,
      filesJson: sealed.filesJson,
      now,
    });
  });

const claimNextJob = (claim: NextJobClaim): Effect.Effect<RunnerJob | null, DbError | ExternalError> =>
  Effect.gen(function* () {
    const { db, mailbox, runnerId, readsArchive, readsTanstack, readsOwnModel, previousMaps, masterKey, onlyScanId } =
      claim;
    const now = new Date();
    const claimed = yield* claimRunnerJobEffect(db, runnerId, now, readsArchive, onlyScanId, readsTanstack);
    if (claimed === null) return null;
    yield* jobTakenSvc(mailbox, claimed.scanId);
    const sealer = yield* sealerEffect(db, masterKey, claimed.tenantId).pipe(
      Effect.tapError(() => Effect.ignore(requeueJob(db, mailbox, claimed.scanId))),
    );
    const unsealer = sealer.open;
    const row = yield* Effect.promise(() => openJobText(unsealer, claimed));
    if (row.prompt === CANNOT_READ || row.priorsJson === CANNOT_READ) {
      yield* failClaimed(db, sealer, runnerId, row.scanId, RUNNER_JOB_UNREADABLE, now);
      return yield* claimNextJob(claim);
    }
    const options = yield* jobOptionsOf(row.optionsJson);
    if (options._tag === "None") {
      yield* failClaimed(db, sealer, runnerId, row.scanId, RUNNER_JOB_BAD_OPTIONS, now);
      return yield* claimNextJob(claim);
    }
    const archive = yield* scanArchiveOfEffect(db, row.scanId, unsealer);
    if (archive !== null && archive.id === null) {
      yield* failClaimed(db, sealer, runnerId, row.scanId, RUNNER_JOB_ARCHIVE_REMOVED, now);
      return yield* claimNextJob(claim);
    }
    const verifyOnly = yield* markVerifyOnlyEffect(db, row.tenantId, row.scanId, claim.verifiesFixes);
    if (verifyOnly !== null && !verifyOnly) {
      yield* failClaimed(db, sealer, runnerId, row.scanId, RUNNER_FIX_CHECK_UNSUPPORTED, now);
      return yield* claimNextJob(claim);
    }
    const personModel = options.value.ownModel === true && readsOwnModel;
    if (options.value.ownModel === true && !readsOwnModel) {
      yield* saveScanModelEffect(db, row.tenantId, row.scanId, options.value.model);
      yield* settleJobModel(db, sealer, row.scanId, options.value, options.value.model);
    }
    const handoverFiles = [
      ...(yield* scanHandoverFilesSvc(
        db,
        row.tenantId,
        {
          scanId: row.scanId,
          repoUrl: row.repoUrl,
          ref: row.ref ?? undefined,
          folders: options.value.scopePaths,
          named: options.value.fixCheckFindings,
        },
        masterKey,
      )),
      ...(previousMaps === undefined
        ? []
        : yield* previousMapFilesSvc(db, previousMaps, row.tenantId, row.repoUrl, row.ref ?? undefined, masterKey)),
      ...(previousMaps === undefined || options.value.checkAgain === true || verifyOnly === true
        ? []
        : yield* checkedStatusesFilesSvc(db, previousMaps, row.tenantId, row.scanId, masterKey)),
    ];
    const handoverNames = handoverFiles.map((file) => file.name);
    const job: RunnerJob = {
      scanId: row.scanId,
      repo: row.repoUrl,
      source: archive?.id ? { kind: "archive" as const, archiveId: archive.id } : { kind: "git" as const },
      ref: row.ref,
      skill: options.value.skill,
      model: personModel ? undefined : options.value.model,
      effort: options.value.effort,
      profile: options.value.profile,
      profileCapUsd: options.value.maxBudgetUsd,
      maxBudgetUsd: options.value.maxBudgetUsd,
      scopePaths: options.value.scopePaths,
      prompt: row.prompt,
      phasePrompts: SCAN_PHASES_ORDER.map((phase) => ({
        phase,
        prompt: buildPhasePrompt(options.value, phase, RUNNER_PROMPT_PLACE, handoverNames),
      })),
      priorsJson: row.priorsJson,
    };
    if (handoverFiles.length > 0) job.handoverFiles = handoverFiles;
    if (verifyOnly) job.verifyOnly = true;
    if (row.resumesScanId !== null) {
      job.resume = true;
      job.resumesScanId = row.resumesScanId;
      job.earlierScanIds = yield* earlierScanIdsEffect(db, row.tenantId, row.resumesScanId);
    }
    return job;
  });

export const jobArchiveSvc = (
  db: DbConnectType,
  reports: R2Bucket,
  runnerId: string,
  scanId: string,
  masterKey?: string,
): Effect.Effect<{ body: ReadableStream | ArrayBuffer }, NotFound | DbError | ExternalError> =>
  Effect.gen(function* () {
    const job = yield* readRunnerJobEffect(db, scanId);
    if (job === null || job.runnerId !== runnerId || job.state !== "claimed")
      return yield* new NotFound({ message: RUNNER_JOB_NOT_FOUND });
    const archive = yield* scanArchiveOfEffect(db, scanId);
    if (archive === null) return yield* new NotFound({ message: RUNNER_JOB_NOT_FOUND });
    const key = archive.id === null ? null : yield* archiveKeyEffect(db, archive.id);
    const object =
      key === null ? null : yield* Effect.tryPromise({ try: () => reports.get(key), catch: toExternalError });
    if (object === null) return yield* new NotFound({ message: RUNNER_JOB_ARCHIVE_REMOVED });
    const unsealer = yield* unsealerEffect(db, masterKey, job.tenantId);
    const body = yield* Effect.promise(() => unsealer.object(object));
    if (body === null) return yield* new NotFound({ message: RUNNER_JOB_ARCHIVE_REMOVED });
    return { body };
  });

export const jobStateSvc = (
  db: DbConnectType,
  runnerId: string,
  scanId: string,
): Effect.Effect<RunnerJobState, NotFound | DbError> =>
  Effect.gen(function* () {
    const job = yield* readRunnerJobEffect(db, scanId);
    if (job === null || job.runnerId !== runnerId) return yield* new NotFound({ message: RUNNER_JOB_NOT_FOUND });
    return { state: job.state };
  });

const keptFiles = (sent: RunnerJobResultBody["files"]): ScanFiles => {
  const kept: ScanFiles = {};
  for (const name of SCAN_KEPT_FILES) {
    const text = sent?.[name];
    if (text !== undefined) kept[name] = text;
  }
  return kept;
};

const branchOf = (ref: string | null, checkout: RunnerJobResultBody["checkout"]): string | null => {
  if (ref) return checkout?.kind === "branch" ? ref : null;
  return normalizeBranchName(checkout?.headBranch ?? "");
};

const usageOfLog = (log: RunnerJobResultBody["agentLog"]) => {
  if (!log) return null;
  const total = parseAgentUsage(log);
  return total === null ? null : { ...total, phases: parseAgentPhases(log) };
};

export const reportJobSvc = (
  db: DbConnectType,
  runnerId: string,
  scanId: string,
  body: RunnerJobResultBody,
  masterKey?: string,
): Effect.Effect<RunnerJobReported, NotFound | ExternalError | DbError> =>
  Effect.gen(function* () {
    const job = yield* readRunnerJobEffect(db, scanId);
    if (job === null || job.runnerId !== runnerId)
      return yield* Effect.fail(new NotFound({ message: RUNNER_JOB_NOT_FOUND }));

    const reported = usageOfAgentRuns(body.usage ?? []);
    const jobOfEndedScan = job.state === "cancelled";
    if (jobOfEndedScan && reported !== null) {
      yield* neonScanRepo(db, masterKey).mark(job.tenantId, scanId, { usage: reported });
      yield* recordReportedModel(db, yield* sealerEffect(db, masterKey, job.tenantId), job, body.model);
      return { accepted: true as const, spendOnly: true as const };
    }

    const files = keptFiles(body.files);
    const succeeded = body.state === "succeeded" && files["REPORT.md"] !== undefined;
    const usage = reported ?? usageOfLog(body.agentLog);
    const archive = yield* scanArchiveOfEffect(db, scanId);
    const sealer = yield* sealerEffect(db, masterKey, job.tenantId);
    const sealed = yield* Effect.tryPromise({
      try: async () => ({
        error: succeeded ? null : await sealer.text(body.error ?? RUNNER_JOB_NO_REPORT),
        filesJson: succeeded ? await sealer.text(JSON.stringify(files)) : null,
      }),
      catch: toExternalError,
    });
    const accepted = yield* reportRunnerJobEffect(db, {
      scanId,
      runnerId,
      state: succeeded ? "succeeded" : "failed",
      error: sealed.error,
      commitSha: archive ? archive.contentSha256 : (body.checkout?.commitSha ?? null),
      branch: archive ? UPLOAD_BRANCH : branchOf(job.ref, body.checkout),
      usageJson: usage === null ? null : JSON.stringify(usage),
      filesJson: sealed.filesJson,
      now: new Date(),
    });
    if (!accepted) return yield* Effect.fail(new NotFound({ message: RUNNER_JOB_NOT_FOUND }));
    yield* recordReportedModel(db, sealer, job, body.model);
    return { accepted: true as const };
  });
