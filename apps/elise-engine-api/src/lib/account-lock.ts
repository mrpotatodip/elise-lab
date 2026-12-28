import { sql } from "drizzle-orm";
import { Effect } from "effect";
import type { LockDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";

type AccountLockTopic =
  | "active-scans"
  | "decision"
  | "duplicate"
  | "free-places"
  | "project-create"
  | "team-invites"
  | "uploads";

export const lockAccount = async (
  tx: LockDbType,
  topic: AccountLockTopic,
  accountId: string,
  ...within: readonly string[]
) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${[topic, accountId, ...within].join(":")}))`);

export const lockAccountEffect = (
  tx: LockDbType,
  topic: AccountLockTopic,
  accountId: string,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({ try: () => lockAccount(tx, topic, accountId), catch: toDbError }).pipe(Effect.asVoid);
