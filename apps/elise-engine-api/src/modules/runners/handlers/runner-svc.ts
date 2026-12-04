import { Effect } from "effect";
import {
  RUNNER_PAIRING_CODE_TTL_MS,
  type CreatedRunner,
  type CreateRunnerBody,
  type EnrolledRunner,
  type EnrollRunnerBody,
  type RunnerIdentity,
  type Runners,
} from "@repo/contracts/elise";
import type { AppDbType, DbConnectType, TenantDbType } from "#/lib/db-connection";
import { Conflict, Forbidden, NotFound, toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import type { FreeSwitch } from "#/modules/billing";
import { errorChainForLog } from "#/lib/redact-log";
import type { TenantEffect } from "#/lib/tenant-effect";
import {
  RUNNER_NOT_FOUND,
  RUNNER_NOTE_TRIES,
  RUNNER_PAIRING_INVALID,
  RUNNER_REMOVE_HALF_DONE,
} from "#/modules/runners/constants";
import {
  claimPairingEffect,
  createRunnerEffect,
  findRunnerByTokenEffect,
  findRunnerTokenHashEffect,
  listRunnersEffect,
  removeRunnerEffect,
  revokeRunnerByTokenEffect,
} from "#/modules/runners/queries";
import type { ListedRunner, RunnerMailbox, RunnerMailboxOf } from "#/modules/runners/types";
import { requireRunnerPlaceEffect } from "./runner-place-svc";
import { generatePairingCode, generateRunnerToken, hashPairingCode, hashRunnerToken } from "#/modules/runners/utils";

export const createRunnerSvc = (
  env: FreeSwitch,
  db: AppDbType & Pick<TenantDbType, "execute">,
  accountId: string,
  userId: string,
  body: CreateRunnerBody,
): Effect.Effect<CreatedRunner, Conflict | Forbidden | DbError> =>
  Effect.gen(function* () {
    yield* requireRunnerPlaceEffect(env, db, accountId);
    const pairingCode = generatePairingCode();
    const codeHash = yield* Effect.promise(() => hashPairingCode(pairingCode));
    const created = yield* createRunnerEffect(db, {
      tenantId: accountId,
      actorUserId: userId,
      name: body.name,
      codeHash,
      expiresAt: new Date(Date.now() + RUNNER_PAIRING_CODE_TTL_MS),
    });
    return { ...created, pairingCode };
  });

export const enrollRunnerSvc = (
  db: DbConnectType,
  body: EnrollRunnerBody,
): Effect.Effect<EnrolledRunner, Forbidden | DbError> =>
  Effect.gen(function* () {
    const token = generateRunnerToken();
    const [codeHash, tokenHash] = yield* Effect.promise(() =>
      Promise.all([hashPairingCode(body.code), hashRunnerToken(token)]),
    );
    const identity = yield* claimPairingEffect(db, { codeHash, tokenHash, now: new Date() });
    if (!identity) return yield* Effect.fail(new Forbidden({ message: RUNNER_PAIRING_INVALID }));
    return { ...identity, token };
  });

const closeMailbox = (mailbox: RunnerMailbox) =>
  Effect.tryPromise({ try: () => mailbox.close(), catch: toExternalError });

const reopenMailbox = (mailbox: RunnerMailbox) =>
  Effect.tryPromise({ try: () => mailbox.reopen(), catch: toExternalError }).pipe(
    Effect.retry({ times: RUNNER_NOTE_TRIES - 1 }),
    Effect.catchTag("ExternalError", (error) =>
      Effect.sync(() => console.error("Runner mailbox not reopened", errorChainForLog(error))).pipe(
        Effect.andThen(new Conflict({ message: RUNNER_REMOVE_HALF_DONE })),
      ),
    ),
  );

const closeLateMailbox = (mailbox: RunnerMailbox) =>
  closeMailbox(mailbox).pipe(
    Effect.retry({ times: RUNNER_NOTE_TRIES - 1 }),
    Effect.catchTag("ExternalError", (error) =>
      Effect.sync(() => console.error("Mailbox of a removed Runner not closed", errorChainForLog(error))),
    ),
  );

export const markRunnerSeenSvc = (mailbox: RunnerMailbox, nowMs: number): Effect.Effect<void> =>
  Effect.tryPromise({ try: () => mailbox.seen(nowMs), catch: toExternalError }).pipe(
    Effect.catchTag("ExternalError", (error) =>
      Effect.sync(() => console.error("Runner last seen not saved", errorChainForLog(error))),
    ),
  );

const withMailboxLastSeen = (mailboxOf: RunnerMailboxOf, { runner, tokenHash }: ListedRunner) => {
  if (tokenHash === null) return Effect.succeed(runner);
  return Effect.tryPromise({ try: () => mailboxOf(tokenHash).lastSeenAt(), catch: toExternalError }).pipe(
    Effect.map((seenAtMs) =>
      seenAtMs === null ? runner : { ...runner, lastSeenAt: new Date(seenAtMs).toISOString() },
    ),
  );
};

export const listRunnersSvc = (
  tenant: TenantEffect<AppDbType>,
  mailboxOf: RunnerMailboxOf,
  accountId: string,
): Effect.Effect<Runners, DbError | ExternalError> =>
  Effect.gen(function* () {
    const listed = yield* tenant((db) => listRunnersEffect(db, accountId, new Date()));
    return yield* Effect.forEach(listed, (entry) => withMailboxLastSeen(mailboxOf, entry), {
      concurrency: "unbounded",
    });
  });

export const removeRunnerSvc = (
  tenant: TenantEffect<AppDbType>,
  mailboxOf: RunnerMailboxOf,
  accountId: string,
  runnerId: string,
): Effect.Effect<{ removed: true }, NotFound | Conflict | DbError | ExternalError> =>
  Effect.gen(function* () {
    const found = yield* tenant((db) => findRunnerTokenHashEffect(db, accountId, runnerId));
    if (found === null) return yield* new NotFound({ message: RUNNER_NOT_FOUND });
    const closed = found.tokenHash === null ? null : mailboxOf(found.tokenHash);
    if (closed !== null) yield* closeMailbox(closed);
    const removed = yield* tenant((db) => removeRunnerEffect(db, accountId, runnerId, new Date())).pipe(
      Effect.tapError(() => (closed === null ? Effect.void : reopenMailbox(closed))),
    );
    if (removed === null) return yield* new NotFound({ message: RUNNER_NOT_FOUND });
    if (removed.tokenHash !== null && removed.tokenHash !== found.tokenHash)
      yield* closeLateMailbox(mailboxOf(removed.tokenHash));
    return { removed: true as const };
  });

export const disconnectRunnerSvc = (
  db: DbConnectType,
  mailboxOf: RunnerMailboxOf,
  token: string,
): Effect.Effect<boolean, Conflict | DbError | ExternalError> =>
  Effect.gen(function* () {
    const tokenHash = yield* Effect.promise(() => hashRunnerToken(token));
    if ((yield* findRunnerByTokenEffect(db, tokenHash)) === null) return false;
    const mailbox = mailboxOf(tokenHash);
    yield* closeMailbox(mailbox);
    return yield* revokeRunnerByTokenEffect(db, tokenHash, new Date()).pipe(
      Effect.tapError(() => reopenMailbox(mailbox)),
    );
  });

export const runnerIdentitySvc = (db: DbConnectType, token: string): Effect.Effect<RunnerIdentity | null, DbError> =>
  Effect.gen(function* () {
    const tokenHash = yield* Effect.promise(() => hashRunnerToken(token));
    return yield* findRunnerByTokenEffect(db, tokenHash);
  });
