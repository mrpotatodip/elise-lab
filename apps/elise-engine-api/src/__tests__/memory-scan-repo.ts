import { Effect } from "effect";
import { Conflict, DbError, NotFound } from "#/lib/effect-query";
import { displayRepoUrlOf, repoIdentityOf } from "#/modules/scan-ledger/utils";
import { isLiveScanState, lastLiveAtOf, scanWritesAllowedOf } from "#/modules/scan-lifecycle";
import { PLAIN_ONLY } from "#/modules/sealed-data";
import type { ScanStatus } from "#/schemas";
import { SCAN_ALREADY_ENDED, type NewScanFile, type RepoRecord, type ScanRepo } from "#/modules/scan-ledger";

type StoredFile = NewScanFile & { accountId: string; scanId: string };

const isLive = (row: ScanStatus, nowMs: number) =>
  isLiveScanState(row.status) && Date.parse(row.updatedAt) >= lastLiveAtOf(nowMs).getTime();

export function memoryScanRepo() {
  const rows = new Map<string, ScanStatus>();
  const files = new Map<string, StoredFile>();
  const repos = new Map<string, RepoRecord>();
  const onRunner = new Map<string, string>();

  const artifactsOf = (scanId: string) =>
    [...files.values()]
      .filter((file) => file.scanId === scanId)
      .map(({ name, sizeBytes, contentType }) => ({ name, sizeBytes, contentType }))
      .toSorted((a, b) => a.name.localeCompare(b.name));

  const runnerOf = (scanId: string) => {
    const runnerId = onRunner.get(scanId);
    return runnerId === undefined ? null : { id: runnerId, name: "runner" };
  };

  const withFiles = (row: ScanStatus): ScanStatus => {
    const artifacts = artifactsOf(row.scanId);
    return {
      ...row,
      artifacts,
      files: artifacts.length > 0 ? artifacts.map((artifact) => artifact.name) : null,
      runner: runnerOf(row.scanId),
    };
  };

  const ownRow = (accountId: string, scanId: string) => {
    const row = rows.get(scanId);
    return row && row.accountId === accountId ? row : undefined;
  };

  const repo: ScanRepo = {
    ensureRepo: (accountId, url, provider) =>
      Effect.sync(() => {
        const identity = repoIdentityOf(url, provider);
        const key = `${accountId}/${identity.provider}/${identity.host ?? ""}/${identity.canonical}`;
        const found = repos.get(key) ?? {
          id: crypto.randomUUID(),
          canonical: identity.canonical,
          url: displayRepoUrlOf(url, provider),
        };
        repos.set(key, found);
        return found;
      }),
    restoreRepo: () => Effect.void,
    create: (params, repoId, nowMs, start) =>
      Effect.suspend(() => {
        const live = [...rows.values()].find((row) => row.repoId === repoId && isLive(row, nowMs));
        if (live) return Effect.fail(new Conflict({ message: `This repo already has an active scan: ${live.scanId}` }));
        if (params.runnerId !== undefined) onRunner.set(params.scanId, params.runnerId);
        const now = new Date().toISOString();
        rows.set(params.scanId, {
          scanId: params.scanId,
          accountId: params.accountId,
          repo: params.repo,
          repoId,
          ref: params.ref ?? null,
          resumesScanId: params.resumesScanId ?? null,
          fixCheckOf: params.fixCheckOf ?? null,
          kind: params.kind ?? "full",
          startChannel: start?.channel ?? null,
          startedBy: start?.channel === "dashboard" || start?.channel === "cli" ? { name: null } : null,
          branch: null,
          branchId: null,
          untrackedReason: null,
          commitSha: null,
          ...params.options,
          status: "queued",
          step: null,
          createdAt: params.createdAt,
          updatedAt: now,
          finishedAt: null,
          error: null,
          files: null,
          usage: null,
        });
        return Effect.void;
      }),
    mark: (accountId, scanId, patch) =>
      Effect.sync(() => {
        const row = rows.get(scanId);
        if (!row || row.accountId !== accountId) return;
        if (scanWritesAllowedOf(row.status) === "spend") {
          if (patch.usage) rows.set(scanId, { ...row, usage: patch.usage });
          return;
        }
        const now = new Date().toISOString();
        const ended = patch.status === "succeeded" || patch.status === "failed";
        rows.set(scanId, {
          ...row,
          ...(patch.status !== undefined && { status: patch.status }),
          ...(patch.step !== undefined && { step: patch.step }),
          ...(patch.error !== undefined && { error: patch.error }),
          ...(patch.commitSha !== undefined && { commitSha: patch.commitSha }),
          ...(patch.branch !== undefined && { branch: patch.branch }),
          ...(patch.resumesScanId === null && { resumesScanId: null }),
          ...(patch.usage && { usage: patch.usage }),
          ...(ended && { finishedAt: now, step: null }),
          updatedAt: now,
        });
      }),
    heartbeat: (accountId, scanId) =>
      Effect.sync(() => {
        const row = rows.get(scanId);
        if (!row || row.accountId !== accountId || !isLiveScanState(row.status)) return;
        rows.set(scanId, { ...row, updatedAt: new Date().toISOString() });
      }),
    addFiles: (accountId, scanId, added) =>
      Effect.sync(() => {
        for (const file of added) files.set(`${scanId}/${file.name}`, { ...file, accountId, scanId });
      }),
    list: (accountId, limit, cursor, filter) =>
      Effect.sync(() => {
        const mine = [...rows.values()]
          .filter(
            (row) =>
              row.accountId === accountId &&
              (cursor === undefined || row.scanId > cursor) &&
              (filter?.repoId === undefined || row.repoId === filter.repoId) &&
              (filter?.status === undefined || row.status === filter.status),
          )
          .toSorted((a, b) => a.scanId.localeCompare(b.scanId));
        const page = mine.slice(0, limit).map(withFiles);
        return { scans: page, nextCursor: mine.length > limit ? page[page.length - 1].scanId : null };
      }),
    get: (accountId, scanId) =>
      Effect.sync(() => {
        const row = rows.get(scanId);
        return row && row.accountId === accountId ? withFiles(row) : null;
      }),
    lockActiveScans: () => Effect.void,
    lockFreePlaces: () => Effect.void,
    activeSince: (accountId, nowMs) =>
      Effect.sync(() =>
        [...rows.values()].filter((row) => row.accountId === accountId && isLive(row, nowMs)).map(withFiles),
      ),
    freeUse: () => Effect.succeed({ dayScans: 0, heldByPause: false }),
    file: (accountId, scanId, name) =>
      Effect.sync(() => {
        const file = files.get(`${scanId}/${name}`);
        return file && file.accountId === accountId ? { r2Key: file.r2Key, contentType: file.contentType } : null;
      }),
    stop: (accountId, scanId, now) =>
      Effect.gen(function* () {
        const row = ownRow(accountId, scanId);
        if (!row) return yield* new NotFound({ message: "Scan not found" });
        if (!isLiveScanState(row.status)) return yield* new Conflict({ message: SCAN_ALREADY_ENDED });
        const at = now.toISOString();
        rows.set(scanId, { ...row, status: "stopped", step: null, finishedAt: at, updatedAt: at });
      }),
    stoppedUsage: (accountId, scanId, usage) =>
      Effect.sync(() => {
        const row = ownRow(accountId, scanId);
        if (row?.status === "stopped") rows.set(scanId, { ...row, usage });
      }),
    runnerTokenHash: () => Effect.succeed(null),
    resumeSource: (accountId, scanId) =>
      Effect.sync(() => {
        const row = ownRow(accountId, scanId);
        if (!row) return null;
        const runnerId = onRunner.get(scanId);
        const repoUrl = [...repos.values()].find((found) => found.id === row.repoId)?.url ?? row.repo;
        const resumedBy = [...rows.values()].find(
          (other) => other.accountId === accountId && other.resumesScanId === scanId,
        );
        return {
          id: scanId,
          status: row.status,
          error: row.error,
          ref: row.ref ?? null,
          fixCheckOf: row.fixCheckOf ?? null,
          kind: row.kind ?? "full",
          maxBudgetUsd: row.maxBudgetUsd,
          profile: row.profile,
          repoUrl,
          provider: "github" as const,
          job:
            runnerId === undefined
              ? null
              : {
                  runnerId,
                  optionsJson: JSON.stringify({
                    skill: row.skill,
                    model: row.model,
                    effort: row.effort,
                    profile: row.profile,
                    maxBudgetUsd: row.maxBudgetUsd,
                  }),
                },
          resumedByScanId: resumedBy?.scanId ?? null,
          archive: null,
        };
      }),
    fixCheckSource: (accountId, scanId) =>
      Effect.sync(() => {
        const row = ownRow(accountId, scanId);
        return row
          ? {
              repoId: row.repoId,
              status: row.status,
              skill: row.skill,
              branchId: row.branchId ?? null,
              untrackedReason: row.untrackedReason ?? null,
              fixCheckOf: row.fixCheckOf ?? null,
            }
          : null;
      }),
    openProblemFingerprints: () => Effect.succeed([]),
    unsealer: () => Effect.succeed(PLAIN_ONLY),
  };

  return { repo, rows, files, repos };
}

export const brokenScanRepo: ScanRepo = {
  ensureRepo: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  restoreRepo: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  create: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  mark: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  heartbeat: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  addFiles: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  list: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  get: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  lockActiveScans: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  lockFreePlaces: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  activeSince: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  freeUse: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  file: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  stop: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  stoppedUsage: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  runnerTokenHash: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  resumeSource: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  fixCheckSource: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  openProblemFingerprints: () => Effect.fail(new DbError({ cause: new Error("db down") })),
  unsealer: () => Effect.fail(new DbError({ cause: new Error("db down") })),
};
