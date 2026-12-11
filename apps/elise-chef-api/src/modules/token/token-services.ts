import type { CreateChefTokenBody } from "@repo/contracts/chef";
import { Effect } from "effect";
import type { ChefDb, ChefDeps } from "#/deps";
import { type DbError, NotFound } from "#/errors";
import { listHelperIdsByTokenEffect } from "#/modules/helper/helper-queries";
import { dropHelperSvc } from "#/modules/line/line-services";
import { findLiveTokenEffect, insertTokenEffect, type LiveToken, revokeTokenEffect } from "./token-queries";

const BEARER = /^Bearer (chef_[0-9a-f]+)$/;

const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const hashOf = (token: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).pipe(
    Effect.map((digest) => hex(new Uint8Array(digest))),
  );

export const createTokenSvc = (
  deps: ChefDeps,
  { name, scope }: CreateChefTokenBody,
): Effect.Effect<{ id: string; token: string }, DbError> =>
  Effect.gen(function* () {
    const token = `chef_${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
    const tokenHash = yield* hashOf(token);
    const id = yield* insertTokenEffect(deps.db, deps.ownerPartyId, { name, scope, tokenHash });
    return { id, token };
  });

export const revokeTokenSvc = (deps: ChefDeps, tokenId: string): Effect.Effect<{ id: string }, NotFound | DbError> =>
  Effect.gen(function* () {
    const revoked = yield* revokeTokenEffect(deps.db, deps.ownerPartyId, tokenId);
    if (!revoked) return yield* new NotFound({ message: "No such Chef token" });
    const helperIds = yield* listHelperIdsByTokenEffect(deps.db, tokenId);
    yield* Effect.forEach(helperIds, (helperId) => dropHelperSvc(deps, helperId), { concurrency: "unbounded" });
    return { id: tokenId };
  });

export const signInSvc = (db: ChefDb, authorization: string | null): Effect.Effect<LiveToken | undefined, DbError> =>
  Effect.gen(function* () {
    const token = BEARER.exec(authorization ?? "")?.[1];
    if (!token) return undefined;
    return yield* findLiveTokenEffect(db, yield* hashOf(token));
  });
