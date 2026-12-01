import type { Effect } from "effect";
import type { ScanArtifact, ScanUsage } from "@repo/contracts/elise";
import type { Conflict, DbError, ExternalError, NotFound } from "#/lib/effect-query";
import type { ScanParams, ScanState, ScanStatus } from "#/schemas";
import type { SourceProviderId } from "#/providers/registry";
import type { Unsealer } from "#/modules/sealed-data";

// -----
// What changes on the way: state, step, error and
// what was spent. Anything left out stays as it is.
// -----
export type ScanPatch = {
  status?: ScanState;
  step?: ScanStatus["step"];
  error?: string | null;
  usage?: ScanUsage | null;
  commitSha?: string | null;
  branch?: string | null;
  resumesScanId?: null;
};

export type RepoRecord = { id: string; canonical: string; url: string };

export type ScanFilter = { repoId?: string; status?: ScanState };

export type NewScanFile = ScanArtifact & { r2Key: string };

export type ScanFileRef = { r2Key: string; contentType: string };

export type ScanPage = { scans: ScanStatus[]; nextCursor: string | null };

// -----
// Neon is the record of every scan. The workflow
// writes it; the routes only read it. R2 holds the
// bytes of each file, and scan_files says where.
// -----
export type ScanRepo = {
  ensureRepo: (accountId: string, url: string, provider?: SourceProviderId) => Effect.Effect<RepoRecord, DbError>;
  restoreRepo: (accountId: string, repoId: string, userId?: string) => Effect.Effect<void, Conflict | DbError>;
  create: (params: ScanParams, repoId: string, nowMs: number) => Effect.Effect<void, DbError | Conflict>;
  mark: (accountId: string, scanId: string, patch: ScanPatch) => Effect.Effect<void, DbError | ExternalError>;
  // -----
  // The Workflow's sign of life: refreshes updated_at of a Scan that
  // is queued or running, and leaves an Ended Scan alone.
  // -----
  heartbeat: (accountId: string, scanId: string) => Effect.Effect<void, DbError>;
  addFiles: (accountId: string, scanId: string, files: NewScanFile[]) => Effect.Effect<void, DbError>;
  list: (accountId: string, limit: number, cursor?: string, filter?: ScanFilter) => Effect.Effect<ScanPage, DbError>;
  get: (accountId: string, scanId: string) => Effect.Effect<ScanStatus | null, DbError>;
  lockActiveScans: (accountId: string) => Effect.Effect<void, DbError>;
  activeSince: (accountId: string, nowMs: number) => Effect.Effect<ScanStatus[], DbError>;
  file: (accountId: string, scanId: string, name: string) => Effect.Effect<ScanFileRef | null, DbError>;
  // -----
  // A person's Stop: ends a live Scan as stopped, drops its findings
  // and cancels its Runner job. NotFound for a Scan the Account does
  // not hold, Conflict for one that already ended.
  // -----
  stop: (accountId: string, scanId: string, now: Date) => Effect.Effect<void, NotFound | Conflict | DbError>;
  // -----
  // The usage metered up to a Stop, written onto the stopped Scan.
  // -----
  stoppedUsage: (accountId: string, scanId: string, usage: ScanUsage) => Effect.Effect<void, DbError>;
  resumeSource: (accountId: string, scanId: string) => Effect.Effect<ResumeSource | null, DbError>;
  // -----
  // Opens the Account's sealed R2 files and text; the master key
  // stays inside the adapter.
  // -----
  unsealer: (accountId: string) => Effect.Effect<Unsealer, DbError>;
};

// -----
// What a resume reads of the Scan it resumes. job is null for a
// Scan that ran in our cloud; archive is null unless an upload
// Scan read a zip (its archiveId is null once the zip is removed).
// -----
export type ResumeSource = {
  id: string;
  status: ScanState;
  error: string | null;
  ref: string | null;
  maxBudgetUsd: number;
  repoUrl: string;
  provider: SourceProviderId;
  job: { runnerId: string; optionsJson: string } | null;
  resumedByScanId: string | null;
  archive: { archiveId: string | null } | null;
};

// -----
// The reads a route makes as one Account, inside withTenant.
// -----
export type ScanReads = Pick<ScanRepo, "list" | "get" | "file">;
