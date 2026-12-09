import type { ChefSpecRevision } from "@repo/contracts/chef";
import { Effect } from "effect";
import type { ChefDeps } from "#/deps";
import { Conflict, type DbError, NotFound } from "#/errors";
import { listDecisionsEffect } from "#/modules/decision/decision-queries";
import { findSessionEffect } from "#/modules/session/session-queries";
import { listRevisionsEffect, saveRevisionEffect, type StoredRevision } from "./spec-queries";
import { isCurrent, isUnderstood } from "./utils/understanding";

export const toRevision = ({ ticketsWritten: _written, ...revision }: StoredRevision): ChefSpecRevision => revision;

const readUnderstandingSvc = (deps: ChefDeps, sessionId: string) =>
  Effect.gen(function* () {
    const session = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const decisions = yield* listDecisionsEffect(deps.db, sessionId);
    return { decisions, understoodAt: session.understoodAt, understood: isUnderstood(session.understoodAt, decisions) };
  });

export const writeSpecSvc = (
  deps: ChefDeps,
  { sessionId, title, body }: { sessionId: string; title: string; body: string },
): Effect.Effect<{ revision: number }, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    const { decisions, understoodAt, understood } = yield* readUnderstandingSvc(deps, sessionId);
    if (!understood) {
      return yield* new Conflict({
        message: "The user has not confirmed a shared understanding. Wait for their Make spec with wait_for_action.",
      });
    }
    const [latest] = yield* listRevisionsEffect(deps.db, sessionId);
    // One Make spec makes one revision: writing again before the next one rewrites it.
    const number = latest ? (isCurrent(latest, understoodAt) ? latest.number : latest.number + 1) : 1;
    const settled = decisions.flatMap(({ id, title: name, answer, comment }) =>
      answer ? [{ id, title: name, answer, comment }] : [],
    );
    yield* saveRevisionEffect(deps.db, sessionId, number, { title, body, decisions: settled });
    yield* Effect.promise(() => deps.lines.changed(sessionId));
    return { revision: number };
  });

export type GetSpecResult = ChefSpecRevision & { latestRevision: number; understood: boolean };

export const getSpecSvc = (
  deps: ChefDeps,
  { sessionId, revision }: { sessionId: string; revision?: number },
): Effect.Effect<GetSpecResult, NotFound | DbError> =>
  Effect.gen(function* () {
    const { understood } = yield* readUnderstandingSvc(deps, sessionId);
    const revisions = yield* listRevisionsEffect(deps.db, sessionId);
    const found = revision === undefined ? revisions[0] : revisions.find(({ number }) => number === revision);
    if (!found) return yield* new NotFound({ message: "The Session has no such Spec revision" });
    return { ...toRevision(found), latestRevision: revisions[0].number, understood };
  });
