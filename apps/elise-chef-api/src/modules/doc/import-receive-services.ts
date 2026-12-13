import { Effect } from "effect";
import type { ChefDeps } from "#/deps";
import type { DbError } from "#/errors";
import { tellSessionSvc } from "#/modules/line/line-services";
import { findSessionEffect, setImportErrorEffect } from "#/modules/session/session-queries";
import { importDocsSvc } from "./doc-services";
import type { DocFile } from "./utils/doc-files";

const IMPORT_ERROR_MAX = 2000;

export type ImportReply = { sessionId: string } & ({ files: readonly DocFile[] } | { message: string });

export const receiveImportSvc = (
  deps: ChefDeps,
  ownerPartyId: string,
  reply: ImportReply,
): Effect.Effect<void, DbError> =>
  Effect.gen(function* () {
    const owned = { ...deps, ownerPartyId };
    const { codebase } = yield* findSessionEffect(owned.db, ownerPartyId, reply.sessionId);
    const failure =
      "message" in reply
        ? reply.message
        : yield* importDocsSvc(owned, { ...codebase, files: reply.files }).pipe(
            Effect.as(null),
            Effect.catchTags({
              Invalid: ({ message }) => Effect.succeed(message),
              Conflict: ({ message }) => Effect.succeed(message),
            }),
          );
    yield* setImportErrorEffect(owned.db, reply.sessionId, failure?.slice(0, IMPORT_ERROR_MAX) ?? null);
    yield* tellSessionSvc(owned, reply.sessionId);
  }).pipe(Effect.catchTag("NotFound", () => Effect.void));
