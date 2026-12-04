import { runnerMailboxOn } from "#/modules/runners/utils";
import type { RunnerMailbox, RunnerMailboxRecord } from "#/modules/runners/types";
import type { Bindings } from "#/types/variables";

export function memoryRunnerMailboxes() {
  const records = new Map<string, RunnerMailboxRecord>();
  let down = false;
  let notesToLose = 0;

  const reachable = () => (down ? Promise.reject(new Error("mailbox unreachable")) : Promise.resolve());

  const mailbox = (_env: Bindings, tokenHash: string): RunnerMailbox => {
    const stored = runnerMailboxOn({
      read: async () => {
        await reachable();
        return records.get(tokenHash);
      },
      write: async (record) => {
        await reachable();
        records.set(tokenHash, record);
      },
    });
    return {
      ...stored,
      putNote: (scanId, requeued) => {
        if (notesToLose === 0) return stored.putNote(scanId, requeued);
        notesToLose -= 1;
        return Promise.reject(new Error("mailbox unreachable"));
      },
    };
  };

  return {
    mailbox,
    isClosed: (tokenHash: string) => records.get(tokenHash)?.closed === true,
    loseNotes: (times: number) => {
      notesToLose = times;
    },
    breakDown: () => {
      down = true;
    },
    recover: () => {
      down = false;
    },
  };
}
