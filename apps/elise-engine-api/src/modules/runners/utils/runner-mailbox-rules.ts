import { RUNNER_SEEN_SAVE_EVERY_MS } from "#/modules/runners/constants";
import type { RunnerMailbox, RunnerMailboxRecord, RunnerMailboxStorage } from "#/modules/runners/types";

const EMPTY: RunnerMailboxRecord = { closed: false, seenAtMs: null };

export const runnerMailboxOn = (storage: RunnerMailboxStorage): RunnerMailbox => {
  const current = async () => (await storage.read()) ?? EMPTY;
  return {
    seen: async (nowMs) => {
      const record = await current();
      if (record.closed) return;
      if (record.seenAtMs !== null && nowMs - record.seenAtMs < RUNNER_SEEN_SAVE_EVERY_MS) return;
      await storage.write({ ...record, seenAtMs: nowMs });
    },
    lastSeenAt: async () => (await current()).seenAtMs,
    close: () => storage.write({ closed: true, seenAtMs: null }),
  };
};
