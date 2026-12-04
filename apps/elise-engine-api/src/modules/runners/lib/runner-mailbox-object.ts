import { DurableObject } from "cloudflare:workers";
import type { RunnerMailbox, RunnerMailboxRecord } from "#/modules/runners/types";
import { runnerMailboxOn } from "#/modules/runners/utils";
import type { Bindings } from "#/types/variables";

const RECORD_KEY = "mailbox";

export class RunnerMailboxObject extends DurableObject<Bindings> {
  private mailbox(): RunnerMailbox {
    return runnerMailboxOn({
      read: () => this.ctx.storage.get<RunnerMailboxRecord>(RECORD_KEY),
      write: (record) => this.ctx.storage.put(RECORD_KEY, record),
    });
  }

  seen(nowMs: number) {
    return this.mailbox().seen(nowMs);
  }

  lastSeenAt() {
    return this.mailbox().lastSeenAt();
  }

  close() {
    return this.mailbox().close();
  }
}

export const durableRunnerMailbox = (env: Bindings, tokenHash: string): RunnerMailbox => {
  const stub = env.RUNNER_MAILBOX.getByName(tokenHash);
  return {
    seen: (nowMs) => stub.seen(nowMs),
    lastSeenAt: () => stub.lastSeenAt(),
    close: () => stub.close(),
  };
};
