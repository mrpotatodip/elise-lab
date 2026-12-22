import type { RunnerIdentity, RunnerJob, RunnerJobSourceValue } from "@repo/contracts/elise";
import type { DbConnectType } from "#/lib/db-connection";
import type { PreviousMapStore } from "#/modules/previous-map";

// -----
// Runner mailbox
// -----
export type RunnerMailbox = {
  seen: (nowMs: number) => Promise<void>;
  lastSeenAt: () => Promise<number | null>;
  putNote: (scanId: string, requeued?: boolean) => Promise<void>;
  waitingNote: (sources: readonly string[]) => Promise<number | null>;
  noteRead: (note: number, sources: readonly string[]) => Promise<void>;
  isQueued: (scanId: string) => Promise<boolean>;
  taken: (scanId: string) => Promise<void>;
  close: () => Promise<void>;
  reopen: () => Promise<void>;
};

export type RunnerMailboxRecord = {
  closed: boolean;
  seenAtMs: number | null;
  notes?: number;
  read?: { note: number; sources: string };
  queued?: string[];
  taken?: string[];
};

export type RunnerMailboxStorage = {
  read: () => Promise<RunnerMailboxRecord | undefined>;
  write: (record: RunnerMailboxRecord) => Promise<void>;
};

export type RunnerMailboxOf = (tokenHash: string) => RunnerMailbox;

export type RunnerJobNote = { scanId: string; untoldError: string; requeued?: boolean };

export type RunnerClaimRequest = {
  mailbox: RunnerMailbox;
  sources: readonly string[] | undefined;
  scanId: string | undefined;
  ownModel: boolean | undefined;
  identify: () => Promise<RunnerIdentity | null>;
  db: () => DbConnectType;
  previousMaps: PreviousMapStore;
  masterKey: string | undefined;
};

export type NextJobClaim = {
  db: DbConnectType;
  mailbox: RunnerMailbox;
  runnerId: string;
  sources: readonly RunnerJobSourceValue[];
  readsOwnModel: boolean;
  verifiesFixes: boolean;
  previousMaps?: PreviousMapStore;
  masterKey?: string;
  onlyScanId?: string;
};

export type RunnerClaim = { known: false } | { known: true; job: RunnerJob | null };
