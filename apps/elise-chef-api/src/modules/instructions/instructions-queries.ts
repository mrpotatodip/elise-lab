import type { ChefInstructionsKindValue } from "@repo/contracts/chef";
import { chefInstructions } from "@repo/db-elise/schema";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import type { ChefDb } from "#/deps";
import { type DbError, toDbError } from "#/errors";
import { DEFAULT_INSTRUCTIONS } from "./instructions-text";

const ownKind = (ownerPartyId: string, kind: ChefInstructionsKindValue) =>
  and(eq(chefInstructions.ownerPartyId, ownerPartyId), eq(chefInstructions.kind, kind));

export const readInstructionsEffect = (
  db: ChefDb,
  ownerPartyId: string,
  kind: ChefInstructionsKindValue,
): Effect.Effect<string, DbError> =>
  Effect.tryPromise({
    try: () => db.select({ body: chefInstructions.body }).from(chefInstructions).where(ownKind(ownerPartyId, kind)),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row?.body ?? DEFAULT_INSTRUCTIONS[kind]));

export const listSavedInstructionsEffect = (
  db: ChefDb,
  ownerPartyId: string,
): Effect.Effect<{ kind: ChefInstructionsKindValue; body: string }[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ kind: chefInstructions.kind, body: chefInstructions.body })
        .from(chefInstructions)
        .where(eq(chefInstructions.ownerPartyId, ownerPartyId)),
    catch: toDbError,
  });

export const saveInstructionsEffect = (
  db: ChefDb,
  ownerPartyId: string,
  kind: ChefInstructionsKindValue,
  body: string,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .insert(chefInstructions)
        .values({ ownerPartyId, kind, body })
        .onConflictDoUpdate({ target: [chefInstructions.ownerPartyId, chefInstructions.kind], set: { body } }),
    catch: toDbError,
  });

export const deleteInstructionsEffect = (
  db: ChefDb,
  ownerPartyId: string,
  kind: ChefInstructionsKindValue,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.delete(chefInstructions).where(ownKind(ownerPartyId, kind)),
    catch: toDbError,
  });
