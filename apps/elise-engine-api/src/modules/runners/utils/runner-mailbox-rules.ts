import { RUNNER_MAILBOX_QUEUED_KEPT, RUNNER_SEEN_SAVE_EVERY_MS } from "#/modules/runners/constants";
import type { RunnerMailbox, RunnerMailboxRecord, RunnerMailboxStorage } from "#/modules/runners/types";

const EMPTY: RunnerMailboxRecord = { closed: false, seenAtMs: null };

const noteOf = (record: RunnerMailboxRecord) => record.notes ?? 0;

const queuedWithout = (record: RunnerMailboxRecord, scanId: string) =>
  (record.queued ?? []).filter((queued) => queued !== scanId);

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
    putNote: async (scanId) => {
      const record = await current();
      if (record.closed) return;
      const queued = [...queuedWithout(record, scanId), scanId].slice(-RUNNER_MAILBOX_QUEUED_KEPT);
      await storage.write({ ...record, notes: noteOf(record) + 1, queued });
    },
    isQueued: async (scanId) => (await current()).queued?.includes(scanId) === true,
    taken: async (scanId) => {
      const record = await current();
      if (record.closed) return;
      await storage.write({ ...record, queued: queuedWithout(record, scanId) });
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
