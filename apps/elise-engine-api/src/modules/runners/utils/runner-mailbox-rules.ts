import { RUNNER_SEEN_SAVE_EVERY_MS } from "#/modules/runners/constants";
import type { RunnerMailbox, RunnerMailboxRecord, RunnerMailboxStorage } from "#/modules/runners/types";

const EMPTY: RunnerMailboxRecord = { closed: false, seenAtMs: null };

const noteOf = (record: RunnerMailboxRecord) => record.notes ?? 0;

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
    putNote: async () => {
      const record = await current();
      if (record.closed) return;
      await storage.write({ ...record, notes: noteOf(record) + 1 });
    },
    waitingNote: async (sources) => {
      const record = await current();
      const note = noteOf(record);
      const read = !record.closed && record.read?.note === note && record.read.sources === sources.join();
      return read ? null : note;
    },
    noteRead: async (note, sources) => {
      const record = await current();
      if (record.closed) return;
      await storage.write({ ...record, read: { note, sources: sources.join() } });
    },
    close: () => storage.write({ closed: true, seenAtMs: null }),
  };
};
