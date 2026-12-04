import { DurableObject } from "cloudflare:workers";
import { RUNNER_MAILBOX_RECORD_KEY } from "#/modules/runners/constants";
import type { RunnerMailbox, RunnerMailboxRecord } from "#/modules/runners/types";
import { runnerMailboxOn } from "#/modules/runners/utils";
import type { Bindings } from "#/types/variables";

export class RunnerMailboxObject extends DurableObject<Bindings> {
  private mailbox(): RunnerMailbox {
    return runnerMailboxOn({
      read: () => this.ctx.storage.get<RunnerMailboxRecord>(RUNNER_MAILBOX_RECORD_KEY),
      write: (record) => this.ctx.storage.put(RUNNER_MAILBOX_RECORD_KEY, record),
    });
  }

  seen(nowMs: number) {
    return this.mailbox().seen(nowMs);
  }

  lastSeenAt() {
    return this.mailbox().lastSeenAt();
  }

  putNote(scanId: string, requeued?: boolean) {
    return this.mailbox().putNote(scanId, requeued);
  }

  isQueued(scanId: string) {
    return this.mailbox().isQueued(scanId);
  }

  taken(scanId: string) {
    return this.mailbox().taken(scanId);
  }

  waitingNote(sources: readonly string[]) {
    return this.mailbox().waitingNote(sources);
  }

  noteRead(note: number, sources: readonly string[]) {
    return this.mailbox().noteRead(note, sources);
  }

  close() {
    return this.mailbox().close();
  }

  reopen() {
    return this.mailbox().reopen();
  }
}

export const durableRunnerMailbox = (env: Bindings, tokenHash: string): RunnerMailbox => {
  const stub = () => env.RUNNER_MAILBOX.getByName(tokenHash);
  return {
    seen: (nowMs) => stub().seen(nowMs),
    lastSeenAt: () => stub().lastSeenAt(),
    putNote: (scanId, requeued) => stub().putNote(scanId, requeued),
    isQueued: (scanId) => stub().isQueued(scanId),
    taken: (scanId) => stub().taken(scanId),
    waitingNote: (sources) => stub().waitingNote(sources),
    noteRead: (note, sources) => stub().noteRead(note, sources),
    close: () => stub().close(),
    reopen: () => stub().reopen(),
  };
};
