// -----
// Runner mailbox
// -----
export type RunnerMailbox = {
  seen: (nowMs: number) => Promise<void>;
  lastSeenAt: () => Promise<number | null>;
  putNote: (scanId: string) => Promise<void>;
  waitingNote: (sources: readonly string[]) => Promise<number | null>;
  noteRead: (note: number, sources: readonly string[]) => Promise<void>;
  isQueued: (scanId: string) => Promise<boolean>;
  taken: (scanId: string) => Promise<void>;
  close: () => Promise<void>;
};

export type RunnerMailboxRecord = {
  closed: boolean;
  seenAtMs: number | null;
  notes?: number;
  read?: { note: number; sources: string };
  queued?: string[];
};

export type RunnerMailboxStorage = {
  read: () => Promise<RunnerMailboxRecord | undefined>;
  write: (record: RunnerMailboxRecord) => Promise<void>;
};

export type RunnerMailboxOf = (tokenHash: string) => RunnerMailbox;

export type RunnerJobNote = { scanId: string; untoldError: string };
