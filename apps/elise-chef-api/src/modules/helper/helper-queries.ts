import type { ChefCodebase } from "@repo/contracts/chef";
import { chefHelpers } from "@repo/db-elise/schema";
import { and, asc, eq } from "drizzle-orm";
import { Effect } from "effect";
import type { ChefDb } from "#/deps";
import { DbError } from "#/errors";

const toDbError = (cause: unknown) => new DbError({ cause });

export type StoredHelper = { id: string; name: string; checkouts: ChefCodebase[] };

const columns = { id: chefHelpers.id, name: chefHelpers.name, checkouts: chefHelpers.checkouts };

// False when the id already belongs to another owner.
export const upsertHelperEffect = (
  db: ChefDb,
  helper: { id: string; ownerPartyId: string; tokenId: string; name: string },
): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .insert(chefHelpers)
        .values(helper)
        .onConflictDoUpdate({
          target: chefHelpers.id,
          set: { tokenId: helper.tokenId, name: helper.name, seenAt: new Date() },
          setWhere: eq(chefHelpers.ownerPartyId, helper.ownerPartyId),
        })
        .returning({ id: chefHelpers.id }),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.length > 0));

export const saveCheckoutsEffect = (
  db: ChefDb,
  helperId: string,
  checkouts: readonly ChefCodebase[],
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(chefHelpers)
        .set({ checkouts: [...checkouts], seenAt: new Date() })
        .where(eq(chefHelpers.id, helperId)),
    catch: toDbError,
  });

export const listHelpersEffect = (db: ChefDb, ownerPartyId: string): Effect.Effect<StoredHelper[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select(columns)
        .from(chefHelpers)
        .where(eq(chefHelpers.ownerPartyId, ownerPartyId))
        .orderBy(asc(chefHelpers.name)),
    catch: toDbError,
  });

export const findHelperEffect = (
  db: ChefDb,
  ownerPartyId: string,
  helperId: string,
): Effect.Effect<StoredHelper | undefined, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select(columns)
        .from(chefHelpers)
        .where(and(eq(chefHelpers.id, helperId), eq(chefHelpers.ownerPartyId, ownerPartyId))),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row));

export const listHelperIdsByTokenEffect = (db: ChefDb, tokenId: string): Effect.Effect<string[], DbError> =>
  Effect.tryPromise({
    try: () => db.select({ id: chefHelpers.id }).from(chefHelpers).where(eq(chefHelpers.tokenId, tokenId)),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.map((row) => row.id)));
