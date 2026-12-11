import { Effect, Option } from "effect";
import type { ChefDeps } from "#/deps";
import { Conflict, type DbError, Invalid, type NotFound } from "#/errors";
import { listHelpersSvc, NO_AGENT, requireAgentSvc } from "#/modules/helper/helper-services";
import { helperTooOldFor, tooOldText } from "#/modules/helper/utils/helper-protocol";
import { sendToHelperSvc, untilChangedSvc } from "#/modules/line/line-services";
import { findSessionEffect, setImportErrorEffect, type StoredSession } from "#/modules/session/session-queries";
import { findCodebaseEffect } from "./doc-queries";

const NO_ANSWER = "The agent did not answer the Import. Update `elise` on your Mac and try again.";

const helperForSvc = (deps: ChefDeps, { helperId, codebase }: StoredSession) =>
  Effect.gen(function* () {
    if (helperId) {
      yield* requireAgentSvc(deps, helperId, codebase, "import");
      return helperId;
    }
    const connected = (yield* listHelpersSvc(deps)).filter((helper) => helper.connected);
    const reporting = connected.filter((helper) =>
      helper.checkouts.some(({ path, remote }) => path === codebase.path && remote === codebase.remote),
    );
    const current = reporting.find((helper) => !helperTooOldFor(helper.protocol).includes("import"));
    if (current) return current.id;
    if (reporting.length > 0) return yield* new Conflict({ message: tooOldText("import") });
    const message = connected.length > 0 ? `No connected Mac reports ${codebase.path} as this checkout.` : NO_AGENT;
    return yield* new Conflict({ message });
  });

export const requestImportSvc = (
  deps: ChefDeps,
  sessionId: string,
): Effect.Effect<{ imported: boolean }, NotFound | Conflict | Invalid | DbError> =>
  Effect.gen(function* () {
    const session = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const codebase = findCodebaseEffect(deps.db, deps.ownerPartyId, sessionId);
    if ((yield* codebase).docsImportedAt) return { imported: false };
    const helperId = yield* helperForSvc(deps, session);
    yield* setImportErrorEffect(deps.db, sessionId, null);
    const request = { type: "import" as const, sessionId, path: session.codebase.path };
    if (!(yield* sendToHelperSvc(deps, helperId, request))) return yield* new Conflict({ message: NO_AGENT });
    const answered = Effect.gen(function* () {
      if ((yield* codebase).docsImportedAt) return Option.some(null);
      const { importError } = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
      return importError === null ? Option.none() : Option.some(importError);
    });
    const outcome = yield* untilChangedSvc(deps, sessionId, deps.pickupMs, answered);
    if (Option.isNone(outcome)) return yield* new Conflict({ message: NO_ANSWER });
    if (outcome.value !== null) return yield* new Invalid({ message: outcome.value });
    return { imported: true };
  });
