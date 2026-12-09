import { Effect } from "effect";
import type { ChefDb, ChefDeps } from "#/deps";
import { type DbError, NotFound } from "#/errors";
import { listHelperIdsByTokenEffect } from "#/modules/helper/helper-queries";
import { findLiveTokenEffect, insertTokenEffect, revokeTokenEffect } from "./token-queries";

const BEARER = /^Bearer (chef_[0-9a-f]+)$/;

const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const hashOf = (token: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).pipe(
    Effect.map((digest) => hex(new Uint8Array(digest))),
  );

export const createTokenSvc = (deps: ChefDeps, name: string): Effect.Effect<{ id: string; token: string }, DbError> =>
  Effect.gen(function* () {
    const token = `chef_${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
    const id = yield* insertTokenEffect(deps.db, deps.ownerPartyId, name, yield* hashOf(token));
    return { id, token };
  });

// A revoked token also loses the line a helper already holds with it.
export const revokeTokenSvc = (deps: ChefDeps, tokenId: string): Effect.Effect<{ id: string }, NotFound | DbError> =>
  Effect.gen(function* () {
    const revoked = yield* revokeTokenEffect(deps.db, deps.ownerPartyId, tokenId);
    if (!revoked) return yield* new NotFound({ message: "No such Chef token" });
    const helperIds = yield* listHelperIdsByTokenEffect(deps.db, tokenId);
    yield* Effect.promise(() => Promise.all(helperIds.map((helperId) => deps.helpers.drop(helperId))));
    return { id: tokenId };
  });

export const signInSvc = (
  db: ChefDb,
  authorization: string | null,
): Effect.Effect<{ tokenId: string; ownerPartyId: string } | undefined, DbError> =>
  Effect.gen(function* () {
    const token = BEARER.exec(authorization ?? "")?.[1];
    if (!token) return undefined;
    return yield* findLiveTokenEffect(db, yield* hashOf(token));
  });
