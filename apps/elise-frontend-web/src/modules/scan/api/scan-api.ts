import { createServerFn } from "@tanstack/react-start";
import {
  CreateScanInputSchema,
  FindingListSchema,
  FindingsFileSchema,
  RepoDetailSchema,
  RepoListSchema,
  RepoParamSchema,
  SEVERITIES,
  fromRecorded,
  type Finding,
  OverviewSchema,
  type Severity,
  ScanQueuedSchema,
  ScanCursorInputSchema,
  ScanDiffSchema,
  ScanFileInputSchema,
  ScanIdInputSchema,
  ScanListSchema,
  ScanStatusSchema,
  ScanTraceInputSchema,
  TraceSchema,
  VerdictInputSchema,
  VerdictSchema,
} from "../schemas";
import { EngineError, engineFetch, engineJson, jsonPost, type EngineAuth } from "#/lib/engine-client";
import { realRepos } from "#/lib/real-repos";
import { engineAuth } from "#/modules/auth/server/session";
import { scanCreateBodyOf } from "../utils";

export const fetchScans = createServerFn({ method: "GET" })
  .validator(ScanCursorInputSchema)
  .handler(async ({ data }) => {
    const query = data.cursor ? `?cursor=${encodeURIComponent(data.cursor)}` : "";
    return engineJson(ScanListSchema, `/scans${query}`, {}, await engineAuth());
  });

export const fetchScanRepos = createServerFn({ method: "GET" }).handler(async () => {
  const list = await engineJson(RepoListSchema, "/repos", {}, await engineAuth());
  return { ...list, repos: realRepos(list.repos) };
});

export const fetchScanRepoBranches = createServerFn({ method: "GET" })
  .validator(RepoParamSchema)
  .handler(async ({ data }) => engineJson(RepoDetailSchema, `/repos/${data.repoId}`, {}, await engineAuth()));

export const fetchScan = createServerFn({ method: "GET" })
  .validator(ScanIdInputSchema)
  .handler(async ({ data }) => {
    return engineJson(ScanStatusSchema, `/scans/${data.scanId}`, {}, await engineAuth());
  });

export const fetchScanTrace = createServerFn({ method: "GET" })
  .validator(ScanTraceInputSchema)
  .handler(async ({ data }) => {
    const query = data.after ? `?after=${encodeURIComponent(data.after)}` : "";
    return engineJson(TraceSchema, `/scans/${data.scanId}/trace${query}`, {}, await engineAuth());
  });

export const stopScan = createServerFn({ method: "POST" })
  .validator(ScanIdInputSchema)
  .handler(async ({ data }) =>
    engineJson(ScanStatusSchema, `/scans/${data.scanId}/stop`, { method: "POST" }, await engineAuth()),
  );

export const resumeScan = createServerFn({ method: "POST" })
  .validator(ScanIdInputSchema)
  .handler(async ({ data }) =>
    engineJson(ScanQueuedSchema, `/scans/${data.scanId}/resume`, { method: "POST" }, await engineAuth()),
  );

export const fetchScanFile = createServerFn({ method: "GET" })
  .validator(ScanFileInputSchema)
  .handler(async ({ data }) => {
    const res = await engineFetch(`/scans/${data.scanId}/files/${data.file}`, {}, await engineAuth());
    return res.text();
  });

export const createScan = createServerFn({ method: "POST" })
  .validator(CreateScanInputSchema)
  .handler(async ({ data }) =>
    engineJson(ScanQueuedSchema, "/scans", jsonPost(JSON.stringify(scanCreateBodyOf(data))), await engineAuth()),
  );

const RECORDED_PAGE = 100;

// -----
// A scan records its findings in Neon, except an older full-Skill scan,
// whose findings.json is the only source. A missing file means nothing was
// saved. Any other failure is raised, not shown as "No findings".
// -----
async function readFindings(auth: EngineAuth, scanId: string): Promise<Finding[]> {
  const path = `/findings?scanId=${encodeURIComponent(scanId)}&limit=${RECORDED_PAGE}`;
  let page = await engineJson(FindingListSchema, path, {}, auth);
  const recorded = [...page.findings];
  while (page.nextCursor !== null) {
    page = await engineJson(FindingListSchema, `${path}&cursor=${page.nextCursor}`, {}, auth);
    recorded.push(...page.findings);
  }
  if (recorded.length > 0) return recorded.map(fromRecorded);
  try {
    const res = await engineFetch(`/scans/${scanId}/files/findings.json`, {}, auth);
    return FindingsFileSchema.parse(await res.json());
  } catch (error) {
    if (error instanceof EngineError && error.status === 404) return [];
    throw error;
  }
}

export const fetchScanFindings = createServerFn({ method: "GET" })
  .validator(ScanIdInputSchema)
  .handler(async ({ data }) => {
    return readFindings(await engineAuth(), data.scanId);
  });

// -----
// Scan counts come from the newest page of scans. Open findings come from
// the repo list, which counts every repo's open findings exactly.
// -----
export const fetchOverview = createServerFn({ method: "GET" }).handler(async () => {
  const auth = await engineAuth();
  const [list, repoList] = await Promise.all([
    engineJson(ScanListSchema, "/scans", {}, auth),
    engineJson(RepoListSchema, "/repos", {}, auth),
  ]);

  const byState = { queued: 0, running: 0, succeeded: 0, failed: 0 };
  for (const scan of list.scans) if (scan.status !== "stopped") byState[scan.status] += 1;

  const severity = { critical: 0, high: 0, medium: 0, low: 0, informational: 0 } satisfies Record<Severity, number>;
  let needsValidation = 0;
  const repos = realRepos(repoList.repos);
  for (const { open } of repos) {
    needsValidation += open.needsValidation;
    for (const key of SEVERITIES) severity[key] += open.severity[key];
  }

  return OverviewSchema.parse({
    total: list.scans.length,
    hasMore: list.nextCursor !== null,
    byState,
    severity,
    needsValidation,
    repos: repos.length,
  });
});

export const fetchScanReplaySource = createServerFn({ method: "GET" })
  .validator(ScanIdInputSchema)
  .handler(async ({ data }) => {
    const auth = await engineAuth();
    const [trace, recorded] = await Promise.all([
      engineJson(TraceSchema, `/scans/${data.scanId}/trace`, {}, auth),
      engineJson(
        FindingListSchema,
        `/findings?scanId=${encodeURIComponent(data.scanId)}&limit=${RECORDED_PAGE}`,
        {},
        auth,
      ),
    ]);
    return {
      trace: trace.entries,
      findings: recorded.findings.map((finding) => ({ ...fromRecorded(finding), createdAt: finding.createdAt })),
    };
  });

export const fetchScanDiff = createServerFn({ method: "GET" })
  .validator(ScanIdInputSchema)
  .handler(async ({ data }) => engineJson(ScanDiffSchema, `/scans/${data.scanId}/diff`, {}, await engineAuth()));

export const fetchVerdict = createServerFn({ method: "GET" })
  .validator(VerdictInputSchema)
  .handler(async ({ data }) =>
    engineJson(VerdictSchema, `/repos/${data.repoId}/verdict?commit=${data.commit}`, {}, await engineAuth()),
  );
