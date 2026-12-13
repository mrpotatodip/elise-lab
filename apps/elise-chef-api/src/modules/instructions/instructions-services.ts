import {
  CHEF_INSTRUCTIONS_KIND_VALUES,
  type ChefInstructions,
  type ChefInstructionsKindValue,
} from "@repo/contracts/chef";
import { Effect } from "effect";
import type { ChefDeps } from "#/deps";
import type { DbError } from "#/errors";
import { deleteInstructionsEffect, listSavedInstructionsEffect, saveInstructionsEffect } from "./instructions-queries";
import { DEFAULT_INSTRUCTIONS } from "./instructions-text";

export const listInstructionsSvc = (deps: ChefDeps): Effect.Effect<ChefInstructions[], DbError> =>
  listSavedInstructionsEffect(deps.db, deps.ownerPartyId).pipe(
    Effect.map((saved) =>
      CHEF_INSTRUCTIONS_KIND_VALUES.map((kind) => {
        const own = saved.find((row) => row.kind === kind);
        return { kind, body: own?.body ?? DEFAULT_INSTRUCTIONS[kind], isDefault: !own };
      }),
    ),
  );

export const saveInstructionsSvc = (
  deps: ChefDeps,
  kind: ChefInstructionsKindValue,
  body: string,
): Effect.Effect<{ kind: ChefInstructionsKindValue }, DbError> =>
  saveInstructionsEffect(deps.db, deps.ownerPartyId, kind, body).pipe(Effect.as({ kind }));

export const resetInstructionsSvc = (
  deps: ChefDeps,
  kind: ChefInstructionsKindValue,
): Effect.Effect<{ kind: ChefInstructionsKindValue }, DbError> =>
  deleteInstructionsEffect(deps.db, deps.ownerPartyId, kind).pipe(Effect.as({ kind }));
