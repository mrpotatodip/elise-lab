// -----
// Runner mailbox
// -----
export type RunnerMailbox = {
  seen: (nowMs: number) => Promise<void>;
  lastSeenAt: () => Promise<number | null>;
  close: () => Promise<void>;
};

export type RunnerMailboxRecord = { closed: boolean; seenAtMs: number | null };

export type RunnerMailboxStorage = {
  read: () => Promise<RunnerMailboxRecord | undefined>;
  write: (record: RunnerMailboxRecord) => Promise<void>;
};

export type RunnerMailboxOf = (tokenHash: string) => RunnerMailbox;
