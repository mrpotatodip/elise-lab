import type { ChefSpecDecision, ChefSpecRevision } from "@repo/contracts/chef";
import { chefSpecRevisions } from "@repo/db-elise/schema";
import { desc, eq } from "drizzle-orm";
import { Effect } from "effect";
import type { ChefDb } from "#/deps";
import { DbError } from "#/errors";

const toDbError = (cause: unknown) => new DbError({ cause });

export type StoredRevision = ChefSpecRevision & { ticketsWritten: boolean };

export const listRevisionsEffect = (db: ChefDb, sessionId: string): Effect.Effect<StoredRevision[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select()
        .from(chefSpecRevisions)
        .where(eq(chefSpecRevisions.sessionId, sessionId))
        .orderBy(desc(chefSpecRevisions.number)),
    catch: toDbError,
  }).pipe(
    Effect.map((rows) =>
      rows.map(({ number, title, body, decisions, writtenAt, ticketsWritten }) => ({
        number,
        title,
        body,
        decisions,
        writtenAt: writtenAt.toISOString(),
        ticketsWritten,
      })),
    ),
  );

export const saveRevisionEffect = (
  db: ChefDb,
  sessionId: string,
  number: number,
  spec: { title: string; body: string; decisions: ChefSpecDecision[] },
): Effect.Effect<void, DbError> => {
  const written = { ...spec, writtenAt: new Date(), ticketsWritten: false };
  return Effect.tryPromise({
    try: () =>
      db
        .insert(chefSpecRevisions)
        .values({ sessionId, number, ...written })
        .onConflictDoUpdate({ target: [chefSpecRevisions.sessionId, chefSpecRevisions.number], set: written }),
    catch: toDbError,
  });
};
