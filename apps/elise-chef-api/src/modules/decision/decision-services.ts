import type { ChefDecision } from "@repo/contracts/chef";
import { Effect } from "effect";
import type { ChefDeps } from "#/deps";
import { Conflict, type DbError, Invalid, NotFound } from "#/errors";
import { tellSessionSvc } from "#/modules/line/line-services";
import { findSessionEffect } from "#/modules/session/session-queries";
import { listDecisionsEffect, reopenDecisionEffect, saveDecisionEffect, type StoredDecision } from "./decision-queries";

export type ChefFrontier = { frontier: ChefDecision[]; toCheck: ChefDecision[] };

export const isSettled = (decision: ChefDecision) => decision.state === "settled" || decision.state === "to_check";

export const toChefDecision = ({ rowId: _rowId, comment: _comment, ...decision }: StoredDecision): ChefDecision =>
  decision;

export type RecordDecisionRequest = {
  sessionId: string;
  id: string;
  title: string;
  dependsOn: readonly string[];
};

const idsUnder = (decisions: readonly ChefDecision[], id: string) => {
  const under = new Set<string>();
  const parents = [id];
  for (const parent of parents) {
    for (const child of decisions) {
      if (under.has(child.id) || !child.dependsOn.includes(parent)) continue;
      under.add(child.id);
      parents.push(child.id);
    }
  }
  return under;
};

export const recordDecisionSvc = (
  deps: ChefDeps,
  { sessionId, id, title, dependsOn }: RecordDecisionRequest,
): Effect.Effect<{ id: string }, NotFound | Invalid | DbError> =>
  Effect.gen(function* () {
    yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const decisions = yield* listDecisionsEffect(deps.db, sessionId);
    const under = idsUnder(decisions, id);
    const loop = dependsOn.find((other) => other === id || under.has(other));
    if (loop) return yield* new Invalid({ message: `${id} cannot depend on ${loop}: that would make a loop.` });
    const unknown = dependsOn.find((other) => !decisions.some((decision) => decision.id === other));
    if (unknown) return yield* new Invalid({ message: `${unknown} is not recorded yet. Record it first.` });
    const needed = decisions.filter((decision) => dependsOn.includes(decision.id));
    yield* saveDecisionEffect(
      deps.db,
      sessionId,
      id,
      title,
      needed.map(({ rowId }) => rowId),
    );
    yield* tellSessionSvc(deps, sessionId);
    return { id };
  });

export const reopenDecisionSvc = (
  deps: ChefDeps,
  sessionId: string,
  id: string,
  reason: string | null,
): Effect.Effect<{ id: string }, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const decisions = yield* listDecisionsEffect(deps.db, sessionId);
    const decision = decisions.find((candidate) => candidate.id === id);
    if (!decision) return yield* new NotFound({ message: `The Session has no Decision ${id}` });
    if (!isSettled(decision)) return yield* new Conflict({ message: `${id} is not settled, so it is open already` });
    const under = idsUnder(decisions, id);
    const underRowIds = decisions.filter((other) => under.has(other.id)).map(({ rowId }) => rowId);
    yield* reopenDecisionEffect(deps.db, sessionId, decision.rowId, underRowIds, reason);
    yield* tellSessionSvc(deps, sessionId);
    return { id };
  });

export const readFrontierSvc = (deps: ChefDeps, sessionId: string): Effect.Effect<ChefFrontier, NotFound | DbError> =>
  Effect.gen(function* () {
    yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const decisions = (yield* listDecisionsEffect(deps.db, sessionId)).map(toChefDecision);
    const settled = new Set(decisions.filter(isSettled).map(({ id }) => id));
    return {
      frontier: decisions.filter(
        (decision) => !isSettled(decision) && decision.dependsOn.every((id) => settled.has(id)),
      ),
      toCheck: decisions.filter(({ state }) => state === "to_check"),
    };
  });
