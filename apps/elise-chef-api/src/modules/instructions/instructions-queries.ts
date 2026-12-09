import { chefInstructions } from "@repo/db-elise/schema";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import type { ChefDb } from "#/deps";
import { DbError } from "#/errors";
import { DEFAULT_INSTRUCTIONS, type InstructionsKind } from "./instructions-text";

export const readInstructionsEffect = (
  db: ChefDb,
  ownerPartyId: string,
  kind: InstructionsKind,
): Effect.Effect<string, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ body: chefInstructions.body })
        .from(chefInstructions)
        .where(and(eq(chefInstructions.ownerPartyId, ownerPartyId), eq(chefInstructions.kind, kind))),
    catch: (cause) => new DbError({ cause }),
  }).pipe(Effect.map(([row]) => row?.body ?? DEFAULT_INSTRUCTIONS[kind]));
