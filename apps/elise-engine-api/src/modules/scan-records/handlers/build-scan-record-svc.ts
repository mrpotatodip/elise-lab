import { Effect } from "effect";
import type { ScanUsage } from "@repo/contracts/elise";
import type { StoredFixCheckAnswer } from "@repo/db-elise/schema";
import { FIX_CHECK_ANSWERS_FILE, OPEN_PROBLEM_CHECKS_FILE } from "#/constants";
import { toExternalError, toParseError, type ExternalError, type ParseError } from "#/lib/effect-query";
import type { ScanParams, ScanState } from "#/schemas";
import { readScanFileEffect, scanKey } from "#/modules/scan-store";
import { PLAIN_ONLY, type Unsealer } from "#/modules/sealed-data";
import {
  SCAN_RECORDS_FINDINGS_FILE,
  SCAN_RECORDS_LEDGER_FILE,
  SCAN_RECORDS_METADATA_FILE,
  SCAN_RECORDS_REPORT_FILE,
} from "#/modules/scan-records/constants";
import { SCAN_RECORDS_PROFILE_SKILL } from "#/lib/profile-skill";
import {
  FixCheckAnswerSchema,
  FixCheckAnswersSchema,
  FullFindingsSchema,
  OpenProblemChecksSchema,
  type FullFinding,
  type OpenProblemCheck,
} from "#/modules/scan-records/schemas";
import type { ScanBranch, ScanRecord, ScanResults } from "#/modules/scan-records/types";
import { checkRunnerProfile, fullFindingRowOf, isPartialScan, profileMetOf } from "#/modules/scan-records/utils";

const readText = (
  reports: R2Bucket,
  params: ScanParams,
  file: string,
  unsealer: Unsealer,
): Effect.Effect<string | null, ExternalError> =>
  Effect.gen(function* () {
    const object = yield* readScanFileEffect(reports, scanKey(params.accountId, params.scanId, file));
    if (!object) return null;
    return yield* Effect.tryPromise({
      try: async () => {
        const body = await unsealer.object(object);
        if (body === null) throw new Error(`${file} of the Scan cannot be read`);
        return new Response(body).text();
      },
      catch: toExternalError,
    });
  });

export const openProblemChecksOf = (text: string | null): Effect.Effect<OpenProblemCheck[] | null> =>
  text === null
    ? Effect.succeed(null)
    : Effect.try({ try: () => OpenProblemChecksSchema.parse(JSON.parse(text)), catch: toParseError }).pipe(
        Effect.map(({ checks }) => {
          const kept = new Map<string, OpenProblemCheck>();
          for (const check of checks) if (!kept.has(check.fingerprint)) kept.set(check.fingerprint, check);
          return [...kept.values()];
        }),
        Effect.orElseSucceed(() => null),
      );

export const fixCheckAnswersOf = (text: string | null): Effect.Effect<StoredFixCheckAnswer[]> =>
  Effect.try({ try: () => FixCheckAnswersSchema.parse(JSON.parse(text ?? "")), catch: toParseError }).pipe(
    Effect.map(({ answers }) => {
      const kept = new Map<string, StoredFixCheckAnswer>();
      for (const entry of answers) {
        const { data } = FixCheckAnswerSchema.safeParse(entry);
        if (data && !kept.has(data.fingerprint)) kept.set(data.fingerprint, data);
      }
      return [...kept.values()];
    }),
    Effect.orElseSucceed(() => []),
  );

const readVerifyOnlyScan = (
  reports: R2Bucket,
  params: ScanParams,
  unsealer: Unsealer,
): Effect.Effect<ScanResults, ExternalError> =>
  Effect.gen(function* () {
    const report = yield* readText(reports, params, SCAN_RECORDS_REPORT_FILE, unsealer);
    const fixCheckAnswers = yield* fixCheckAnswersOf(
      yield* readText(reports, params, FIX_CHECK_ANSWERS_FILE, unsealer),
    );
    const scoped = (params.options.scopePaths?.length ?? 0) > 0;
    return {
      findings: [],
      partial: scoped || isPartialScan(report, null, null),
      profileMet: null,
      openProblemChecks: null,
      fixCheckAnswers,
    };
  });

const readProfileScan = (
  reports: R2Bucket,
  params: ScanParams,
  unsealer: Unsealer,
): Effect.Effect<ScanResults, ExternalError | ParseError> =>
  Effect.gen(function* () {
    const findingsText = yield* readText(reports, params, SCAN_RECORDS_FINDINGS_FILE, unsealer);
    const records =
      findingsText === null
        ? []
        : yield* Effect.try({ try: () => FullFindingsSchema.parse(JSON.parse(findingsText)), catch: toParseError });
    const kept = new Map<string, FullFinding>();
    for (const record of records)
      if (record.verdict !== "rejected" && !kept.has(record.fingerprint)) kept.set(record.fingerprint, record);
    const findings = yield* Effect.tryPromise({
      try: () => Promise.all([...kept.values()].map((record) => fullFindingRowOf(record, params))),
      catch: toExternalError,
    });
    const report = yield* readText(reports, params, SCAN_RECORDS_REPORT_FILE, unsealer);
    const ledger = yield* readText(reports, params, SCAN_RECORDS_LEDGER_FILE, unsealer);
    const metadata = yield* readText(reports, params, SCAN_RECORDS_METADATA_FILE, unsealer);
    const openProblemChecks = yield* openProblemChecksOf(
      yield* readText(reports, params, OPEN_PROBLEM_CHECKS_FILE, unsealer),
    );
    const scoped = (params.options.scopePaths?.length ?? 0) > 0;
    const diff = params.options.diffBase !== undefined;
    const check =
      params.runnerId && !scoped && !diff
        ? checkRunnerProfile(params.options.profile, { report, ledger, metadata, findings: findingsText })
        : null;
    return {
      findings,
      partial: scoped || isPartialScan(report, ledger, metadata),
      profileMet: profileMetOf(params.options.profile, check),
      openProblemChecks,
      fixCheckAnswers: null,
    };
  });

export const readScanResultsSvc = (
  reports: R2Bucket,
  params: ScanParams,
  status: ScanState,
  unsealer: Unsealer = PLAIN_ONLY,
  verifyOnly = false,
): Effect.Effect<ScanResults | null, ExternalError | ParseError> =>
  status === "succeeded" && params.options.skill === SCAN_RECORDS_PROFILE_SKILL
    ? (verifyOnly ? readVerifyOnlyScan : readProfileScan)(reports, params, unsealer)
    : Effect.succeed(null);

export const buildScanRecordSvc = (
  reports: R2Bucket,
  params: ScanParams,
  repoId: string,
  branch: ScanBranch,
  status: ScanState,
  error: string | null,
  usage: ScanUsage | null,
  unsealer: Unsealer = PLAIN_ONLY,
): Effect.Effect<ScanRecord, ExternalError | ParseError> =>
  readScanResultsSvc(reports, params, status, unsealer).pipe(
    Effect.map((profile) => scanRecordOf(params, repoId, branch, status, error, usage, profile)),
  );

export const scanRecordOf = (
  params: ScanParams,
  repoId: string,
  branch: ScanBranch,
  status: ScanState,
  error: string | null,
  usage: ScanUsage | null,
  profile: ScanResults | null,
): ScanRecord => {
  return {
    scan: {
      id: params.scanId,
      tenantId: params.accountId,
      repo: params.repo,
      repoId,
      ref: params.ref ?? null,
      branch: branch.name,
      branchId: branch.id,
      untrackedReason: branch.id ? null : branch.reason,
      partial: profile?.partial ?? null,
      profileMet: profile?.profileMet ?? null,
      status,
      skill: params.options.skill,
      model: params.options.model,
      effort: params.options.effort,
      profile: params.options.profile,
      maxBudgetUsd: params.options.maxBudgetUsd.toFixed(2),
      error,
      inputTokens: usage?.inputTokens ?? null,
      outputTokens: usage?.outputTokens ?? null,
      cacheReadTokens: usage?.cacheReadTokens ?? null,
      cacheWriteTokens: usage?.cacheWriteTokens ?? null,
      costUsd: usage ? usage.costUsd.toFixed(4) : null,
      phaseUsage: usage?.phases ?? null,
      openProblemChecks: profile?.openProblemChecks ?? null,
      fixCheckAnswers: profile?.fixCheckAnswers ?? null,
      turns: usage?.turns ?? null,
      durationMs: usage?.durationMs ?? null,
      createdAt: new Date(params.createdAt),
      finishedAt: status === "succeeded" || status === "failed" ? new Date() : null,
    },
    findings: profile ? profile.findings : [],
  };
};
