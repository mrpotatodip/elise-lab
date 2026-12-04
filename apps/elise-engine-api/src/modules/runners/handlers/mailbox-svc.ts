import { Effect } from "effect";
import type { DbConnectType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { errorChainForLog } from "#/lib/redact-log";
import { RUNNER_NOTE_TRIES, RUNNER_NOTE_UNKNOWN } from "#/modules/runners/constants";
import { failQueuedRunnerJobEffect, findRunnerTokenHashEffect } from "#/modules/runners/queries";
import type { RunnerJobNote, RunnerMailbox, RunnerMailboxOf } from "#/modules/runners/types";

const logged = (message: string) => (error: ExternalError) =>
  Effect.sync(() => console.error(message, errorChainForLog(error)));

export const waitingNoteSvc = (mailbox: RunnerMailbox, sources: readonly string[]): Effect.Effect<number | null> =>
  Effect.tryPromise({ try: () => mailbox.waitingNote(sources), catch: toExternalError }).pipe(
    Effect.catchTag("ExternalError", (error) =>
      logged("Runner mailbox not read")(error).pipe(Effect.as(RUNNER_NOTE_UNKNOWN)),
    ),
  );

export const noteReadSvc = (mailbox: RunnerMailbox, note: number, sources: readonly string[]): Effect.Effect<void> =>
  Effect.tryPromise({ try: () => mailbox.noteRead(note, sources), catch: toExternalError }).pipe(
    Effect.catchTag("ExternalError", logged("Runner note not marked read")),
  );

export const tellRunnerSvc = (
  db: DbConnectType,
  mailbox: RunnerMailbox,
  job: RunnerJobNote,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({ try: () => mailbox.putNote(job.scanId, job.requeued), catch: toExternalError }).pipe(
    Effect.retry({ times: RUNNER_NOTE_TRIES - 1 }),
    Effect.catchTag("ExternalError", (error) =>
      logged("Runner note not added")(error).pipe(
        Effect.andThen(failQueuedRunnerJobEffect(db, job.scanId, job.untoldError, new Date())),
      ),
    ),
  );

export const tellRunnerOfJobSvc = (
  db: DbConnectType,
  mailboxOf: RunnerMailboxOf,
  tenantId: string,
  runnerId: string,
  job: RunnerJobNote,
): Effect.Effect<string | null, DbError> =>
  Effect.gen(function* () {
    const found = yield* findRunnerTokenHashEffect(db, tenantId, runnerId);
    if (found === null || found.tokenHash === null) return null;
    yield* tellRunnerSvc(db, mailboxOf(found.tokenHash), job);
    return found.tokenHash;
  });

export const jobTakenSvc = (mailbox: RunnerMailbox, scanId: string): Effect.Effect<void> =>
  Effect.tryPromise({ try: () => mailbox.taken(scanId), catch: toExternalError }).pipe(
    Effect.retry({ times: RUNNER_NOTE_TRIES - 1 }),
    Effect.catchTag("ExternalError", logged("Runner job not marked taken")),
  );

export const jobQueuedSvc = (mailbox: RunnerMailbox, scanId: string): Effect.Effect<boolean> =>
  Effect.tryPromise({ try: () => mailbox.isQueued(scanId), catch: toExternalError }).pipe(
    Effect.catchTag("ExternalError", (error) => logged("Runner mailbox not read")(error).pipe(Effect.as(false))),
  );
