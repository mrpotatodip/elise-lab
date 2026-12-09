import type { ChefToken } from "@repo/contracts/chef";
import { chefTokens } from "@repo/db-elise/schema";
import { and, desc, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import type { ChefDb } from "#/deps";
import { DbError } from "#/errors";

const toDbError = (cause: unknown) => new DbError({ cause });

export const insertTokenEffect = (
  db: ChefDb,
  ownerPartyId: string,
  name: string,
  tokenHash: string,
): Effect.Effect<string, DbError> =>
  Effect.tryPromise({
    try: () => db.insert(chefTokens).values({ ownerPartyId, name, tokenHash }).returning({ id: chefTokens.id }),
    catch: toDbError,
  }).pipe(Effect.map(([saved]) => saved.id));

export const listTokensEffect = (db: ChefDb, ownerPartyId: string): Effect.Effect<ChefToken[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({
          id: chefTokens.id,
          name: chefTokens.name,
          createdAt: chefTokens.createdAt,
          revokedAt: chefTokens.revokedAt,
        })
        .from(chefTokens)
        .where(eq(chefTokens.ownerPartyId, ownerPartyId))
        .orderBy(desc(chefTokens.createdAt)),
    catch: toDbError,
  }).pipe(
    Effect.map((rows) =>
      rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
        revokedAt: row.revokedAt?.toISOString() ?? null,
      })),
    ),
  );

export const findLiveTokenEffect = (
  db: ChefDb,
  tokenHash: string,
): Effect.Effect<{ tokenId: string; ownerPartyId: string } | undefined, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ tokenId: chefTokens.id, ownerPartyId: chefTokens.ownerPartyId })
        .from(chefTokens)
        .where(and(eq(chefTokens.tokenHash, tokenHash), isNull(chefTokens.revokedAt))),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row));

export const revokeTokenEffect = (db: ChefDb, ownerPartyId: string, id: string): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(chefTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(chefTokens.id, id), eq(chefTokens.ownerPartyId, ownerPartyId)))
        .returning({ id: chefTokens.id }),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.length > 0));
