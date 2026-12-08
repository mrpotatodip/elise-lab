import { Effect } from "effect";
import { z } from "zod";
import {
  engineBodyEffect,
  engineFetchEffect,
  engineJsonEffect,
  EngineUnreachable,
  jsonPost,
  type Engine,
  type EngineAuth,
  type EngineCallFailure,
} from "#/lib/engine-effect";
import {
  CreateScanInputSchema,
  FindingListSchema,
  FindingsFileSchema,
  OverviewSchema,
  RepoListSchema,
  SEVERITIES,
  ScanCursorInputSchema,
  ScanDiffSchema,
  ScanFileInputSchema,
  ScanIdInputSchema,
  ScanListSchema,
  ScanQueuedSchema,
  ScanStatusSchema,
  ScanTraceInputSchema,
  TraceSchema,
  VerdictInputSchema,
  VerdictSchema,
  fromRecorded,
  type Finding,
  type Overview,
  type Severity,
} from "../schemas";
import { scanCreateBodyOf } from "../utils";

export const fetchScansEffect = (
  auth: EngineAuth,
  input: z.infer<typeof ScanCursorInputSchema>,
): Effect.Effect<z.infer<typeof ScanListSchema>, EngineCallFailure, Engine> => {
  const query = input.cursor ? `?cursor=${encodeURIComponent(input.cursor)}` : "";
  return engineJsonEffect(ScanListSchema, `/scans${query}`, {}, auth);
};

export const fetchScanEffect = (
  auth: EngineAuth,
  input: z.infer<typeof ScanIdInputSchema>,
): Effect.Effect<z.infer<typeof ScanStatusSchema>, EngineCallFailure, Engine> =>
  engineJsonEffect(ScanStatusSchema, `/scans/${input.scanId}`, {}, auth);

export const fetchScanTraceEffect = (
  auth: EngineAuth,
  input: z.infer<typeof ScanTraceInputSchema>,
): Effect.Effect<z.infer<typeof TraceSchema>, EngineCallFailure, Engine> => {
  const query = input.after ? `?after=${encodeURIComponent(input.after)}` : "";
  return engineJsonEffect(TraceSchema, `/scans/${input.scanId}/trace${query}`, {}, auth);
};

export const stopScanEffect = (
  auth: EngineAuth,
  input: z.infer<typeof ScanIdInputSchema>,
): Effect.Effect<z.infer<typeof ScanStatusSchema>, EngineCallFailure, Engine> =>
  engineJsonEffect(ScanStatusSchema, `/scans/${input.scanId}/stop`, { method: "POST" }, auth);

export const resumeScanEffect = (
  auth: EngineAuth,
  input: z.infer<typeof ScanIdInputSchema>,
): Effect.Effect<z.infer<typeof ScanQueuedSchema>, EngineCallFailure, Engine> =>
  engineJsonEffect(ScanQueuedSchema, `/scans/${input.scanId}/resume`, { method: "POST" }, auth);

export const fetchScanFileEffect = (
  auth: EngineAuth,
  input: z.infer<typeof ScanFileInputSchema>,
): Effect.Effect<string, EngineCallFailure, Engine> =>
  Effect.flatMap(engineFetchEffect(`/scans/${input.scanId}/files/${input.file}`, {}, auth), (res) =>
    Effect.tryPromise({ try: () => res.text(), catch: (cause) => new EngineUnreachable({ cause }) }),
  );

export const createScanEffect = (
  auth: EngineAuth,
  input: z.infer<typeof CreateScanInputSchema>,
): Effect.Effect<z.infer<typeof ScanQueuedSchema>, EngineCallFailure, Engine> =>
  engineJsonEffect(ScanQueuedSchema, "/scans", jsonPost(JSON.stringify(scanCreateBodyOf(input))), auth);

const RECORDED_PAGE = 100;

export const readFindingsEffect = (
  auth: EngineAuth,
  scanId: string,
): Effect.Effect<Finding[], EngineCallFailure, Engine> =>
  Effect.gen(function* () {
    const path = `/findings?scanId=${encodeURIComponent(scanId)}&limit=${RECORDED_PAGE}`;
    let page = yield* engineJsonEffect(FindingListSchema, path, {}, auth);
    const recorded = [...page.findings];
    while (page.nextCursor !== null) {
      page = yield* engineJsonEffect(FindingListSchema, `${path}&cursor=${page.nextCursor}`, {}, auth);
      recorded.push(...page.findings);
    }
    if (recorded.length > 0) return recorded.map(fromRecorded);
    const filePath = `/scans/${scanId}/files/findings.json`;
    const olderScanFile = yield* engineFetchEffect(filePath, {}, auth).pipe(
      Effect.map((res): Response | null => res),
      Effect.catchTag("EngineRefused", (refused) =>
        refused.status === 404 ? Effect.succeed(null) : Effect.fail(refused),
      ),
    );
    return olderScanFile ? yield* engineBodyEffect(FindingsFileSchema, olderScanFile, filePath) : [];
  });

export const fetchOverviewEffect = (auth: EngineAuth): Effect.Effect<Overview, EngineCallFailure, Engine> =>
  Effect.gen(function* () {
    const [list, repoList] = yield* Effect.all(
      [engineJsonEffect(ScanListSchema, "/scans", {}, auth), engineJsonEffect(RepoListSchema, "/repos", {}, auth)],
      { concurrency: 2 },
    );

    const byState = { queued: 0, running: 0, succeeded: 0, failed: 0 };
    for (const scan of list.scans) if (scan.status !== "stopped") byState[scan.status] += 1;

    const severity = { critical: 0, high: 0, medium: 0, low: 0, informational: 0 } satisfies Record<Severity, number>;
    let needsValidation = 0;
    for (const { open } of repoList.repos) {
      needsValidation += open.needsValidation;
      for (const key of SEVERITIES) severity[key] += open.severity[key];
    }

    return yield* Effect.try(() =>
      OverviewSchema.parse({
        total: list.scans.length,
        hasMore: list.nextCursor !== null,
        byState,
        severity,
        needsValidation,
        repos: repoList.repos.length,
      }),
    ).pipe(Effect.orDie);
  });

export const fetchScanDiffEffect = (
  auth: EngineAuth,
  input: z.infer<typeof ScanIdInputSchema>,
): Effect.Effect<z.infer<typeof ScanDiffSchema>, EngineCallFailure, Engine> =>
  engineJsonEffect(ScanDiffSchema, `/scans/${input.scanId}/diff`, {}, auth);

export const fetchVerdictEffect = (
  auth: EngineAuth,
  input: z.infer<typeof VerdictInputSchema>,
): Effect.Effect<z.infer<typeof VerdictSchema>, EngineCallFailure, Engine> =>
  engineJsonEffect(VerdictSchema, `/repos/${input.repoId}/verdict?commit=${input.commit}`, {}, auth);
