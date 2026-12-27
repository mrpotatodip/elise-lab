import type { Effect } from "effect";
import type { ScanStartHint } from "@repo/db-elise";
import type { ScanArtifact, ScanKindValue, ScanStartChannelValue, ScanUsage } from "@repo/contracts/elise";
import type { Conflict, DbError, ExternalError, NotFound } from "#/lib/effect-query";
import type { ScanParams, ScanState, ScanStatus } from "#/schemas";
import type { SourceProviderId } from "#/providers/registry";
import type { FreeUse } from "#/modules/billing";
import type { Unsealer } from "#/modules/sealed-data";

export type RepoPlaces = { limit: number; refusal: { message: string; code?: string } };

export type ScanPatch = {
  status?: ScanState;
  step?: ScanStatus["step"];
  error?: string | null;
  usage?: ScanUsage | null;
  commitSha?: string | null;
  branch?: string | null;
  resumesScanId?: null;
};

export type ScanStart = {
  channel: ScanStartChannelValue;
  userId?: string;
  cliAccessId?: string;
  hint?: ScanStartHint;
};

export type RepoRecord = { id: string; canonical: string; url: string };

export type ScanFilter = { repoId?: string; status?: ScanState };

export type NewScanFile = ScanArtifact & { r2Key: string };

export type ScanFileRef = { r2Key: string; contentType: string };

export type ScanPage = { scans: ScanStatus[]; nextCursor: string | null };

export type ScanRepo = {
  ensureRepo: (
    accountId: string,
    url: string,
    provider?: SourceProviderId,
    places?: RepoPlaces,
  ) => Effect.Effect<RepoRecord, Conflict | DbError>;
  restoreRepo: (
    accountId: string,
    repoId: string,
    userId: string | undefined,
    places: RepoPlaces,
  ) => Effect.Effect<void, Conflict | DbError>;
  lockFreePlaces: (accountId: string) => Effect.Effect<void, DbError>;
  create: (
    params: ScanParams,
    repoId: string,
    nowMs: number,
    start?: ScanStart,
  ) => Effect.Effect<void, DbError | Conflict>;
  mark: (accountId: string, scanId: string, patch: ScanPatch) => Effect.Effect<void, DbError | ExternalError>;
  heartbeat: (accountId: string, scanId: string) => Effect.Effect<void, DbError>;
  addFiles: (accountId: string, scanId: string, files: NewScanFile[]) => Effect.Effect<void, DbError>;
  list: (accountId: string, limit: number, cursor?: string, filter?: ScanFilter) => Effect.Effect<ScanPage, DbError>;
  get: (accountId: string, scanId: string) => Effect.Effect<ScanStatus | null, DbError>;
  lockActiveScans: (accountId: string) => Effect.Effect<void, DbError>;
  activeSince: (accountId: string, nowMs: number) => Effect.Effect<ScanStatus[], DbError>;
  freeUse: (accountId: string, nowMs: number) => Effect.Effect<FreeUse, DbError>;
  file: (accountId: string, scanId: string, name: string) => Effect.Effect<ScanFileRef | null, DbError>;
  stop: (accountId: string, scanId: string, now: Date) => Effect.Effect<void, NotFound | Conflict | DbError>;
  stoppedUsage: (accountId: string, scanId: string, usage: ScanUsage) => Effect.Effect<void, DbError>;
  runnerTokenHash: (accountId: string, runnerId: string) => Effect.Effect<string | null, DbError>;
  resumeSource: (accountId: string, scanId: string) => Effect.Effect<ResumeSource | null, DbError>;
  fixCheckSource: (accountId: string, scanId: string) => Effect.Effect<FixCheckSource | null, DbError>;
  openProblemFingerprints: (accountId: string, branchId: string) => Effect.Effect<string[], DbError>;
  unsealer: (accountId: string) => Effect.Effect<Unsealer, DbError>;
};

export type FixCheckSource = {
  repoId: string;
  status: ScanState;
  skill: string;
  branchId: string | null;
  untrackedReason: string | null;
  fixCheckOf: string | null;
};

export type ResumeSource = {
  id: string;
  status: ScanState;
  error: string | null;
  ref: string | null;
  fixCheckOf: string | null;
  kind: ScanKindValue;
  maxBudgetUsd: number;
  profile: string;
  repoUrl: string;
  provider: SourceProviderId;
  job: { runnerId: string; optionsJson: string } | null;
  resumedByScanId: string | null;
  archive: { archiveId: string | null } | null;
};

export type ScanReads = Pick<ScanRepo, "list" | "get" | "file">;
