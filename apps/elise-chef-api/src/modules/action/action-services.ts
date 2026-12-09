import type { ChefActionBody, ChefActionValue, ChefAgentStateValue } from "@repo/contracts/chef";
import { Effect } from "effect";
import type { ChefDeps } from "#/deps";
import { Conflict, type DbError, type NotFound } from "#/errors";
import { listDecisionsEffect } from "#/modules/decision/decision-queries";
import { reopenDecisionSvc } from "#/modules/decision/decision-services";
import { sendJobSvc } from "#/modules/helper/helper-services";
import { readInstructionsEffect } from "#/modules/instructions/instructions-queries";
import type { InstructionsKind } from "#/modules/instructions/instructions-text";
import { findSessionEffect, listRoundsEffect, type StoredSession } from "#/modules/session/session-queries";
import { listRevisionsEffect } from "#/modules/spec/spec-queries";
import { actionsFor } from "#/modules/spec/utils/understanding";
import {
  findActionEffect,
  offerActionEffect,
  removeActionEffect,
  type SentAction,
  setListeningEffect,
  setUnderstoodEffect,
} from "./action-queries";

const INSTRUCTIONS_FOR: Record<ChefActionValue, InstructionsKind> = {
  make_spec: "spec",
  make_tickets: "tickets",
  keep_going: "grill",
};

const JOB_MESSAGE: Record<ChefActionValue, string> = {
  make_spec: "The user confirmed shared understanding and pressed Make spec. Write the Spec now.",
  make_tickets: "The user pressed Make tickets. Write the Tickets now.",
  keep_going: "The user wants you to keep going: there is no shared understanding yet.",
};

const NOT_WAITING: Record<Exclude<ChefAgentStateValue, "waiting">, string> = {
  working: "The agent is still working. Try again when it has finished.",
  disconnected: "No agent is connected. Start `elise chef run` on your Mac, then try again.",
  none: "No agent is waiting. Ask the agent to call wait_for_action, then try again.",
};

// -----
// A helper that is connected and idle can resume the Claude session,
// so it counts as the waiting agent. An agent started by hand waits
// only while it is inside wait_for_action.
// -----
export const agentStateSvc = (deps: ChefDeps, session: StoredSession): Effect.Effect<ChefAgentStateValue> =>
  Effect.gen(function* () {
    const { helperId, jobsRunning, listeningUntil } = session;
    if (!helperId) return listeningUntil && listeningUntil.getTime() > Date.now() ? "waiting" : "none";
    const connected = yield* Effect.promise(() => deps.helpers.connected(helperId));
    if (!connected) return "disconnected";
    return jobsRunning > 0 ? "working" : "waiting";
  });

const requireWaitingSvc = (deps: ChefDeps, session: StoredSession) =>
  Effect.gen(function* () {
    const state = yield* agentStateSvc(deps, session);
    if (state !== "waiting") return yield* new Conflict({ message: NOT_WAITING[state] });
  });

// Hands an Action to the agent inside wait_for_action, and takes it back when none picks it up.
const handOverSvc = (deps: ChefDeps, sessionId: string, sent: SentAction): Effect.Effect<boolean, DbError> =>
  Effect.gen(function* () {
    if (!(yield* offerActionEffect(deps.db, sessionId, sent))) return false;
    yield* Effect.promise(() => deps.lines.changed(sessionId));
    const deadline = Date.now() + deps.pickupMs;
    while (true) {
      const left = deadline - Date.now();
      const changed = deps.lines.next(sessionId, Math.max(left, 0));
      const offered = yield* findActionEffect(deps.db, sessionId);
      if (offered?.actionId !== sent.actionId) return true;
      if (left <= 0) break;
      yield* Effect.promise(() => changed);
    }
    if (!(yield* removeActionEffect(deps.db, sessionId, sent.actionId))) return true;
    yield* setListeningEffect(deps.db, sessionId, null);
    return false;
  });

const deliverSvc = (
  deps: ChefDeps,
  session: StoredSession,
  action: ChefActionValue,
  note: string,
  message = JOB_MESSAGE[action],
): Effect.Effect<boolean, DbError> => {
  const { id: sessionId, helperId, codebase } = session;
  if (!helperId) return handOverSvc(deps, sessionId, { actionId: crypto.randomUUID(), action, note });
  const lines = [`Chef Session ${sessionId}. ${message}`, ...(note ? [`Their note: ${note}`] : [])];
  return sendJobSvc(deps, {
    helperId,
    sessionId,
    resume: true,
    path: codebase.path,
    message: lines.join("\n"),
    kind: INSTRUCTIONS_FOR[action],
  });
};

export const sendActionSvc = (
  deps: ChefDeps,
  sessionId: string,
  { action, note = "" }: ChefActionBody,
): Effect.Effect<{ action: ChefActionValue }, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    const session = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const rounds = yield* listRoundsEffect(deps.db, sessionId);
    const decisions = yield* listDecisionsEffect(deps.db, sessionId);
    const [latest] = yield* listRevisionsEffect(deps.db, sessionId);
    const roundOpen = rounds.some((round) => !round.answers);
    const state = { asked: rounds.length > 0, roundOpen, decisions, understoodAt: session.understoodAt, latest };
    if (!actionsFor(state).includes(action)) {
      return yield* new Conflict({ message: "The Session is not ready for that. Look at it again." });
    }
    yield* requireWaitingSvc(deps, session);
    // Saved before the agent gets the Action: write_spec reads it.
    const understoodAt = { make_spec: new Date(), make_tickets: session.understoodAt, keep_going: null }[action];
    yield* setUnderstoodEffect(deps.db, sessionId, understoodAt);
    if (!(yield* deliverSvc(deps, session, action, note.trim()))) {
      yield* setUnderstoodEffect(deps.db, sessionId, session.understoodAt);
      yield* Effect.promise(() => deps.lines.changed(sessionId));
      return yield* new Conflict({ message: NOT_WAITING.none });
    }
    yield* Effect.promise(() => deps.lines.changed(sessionId));
    return { action };
  });

// -----
// The owner reopening a Decision starts the agent again. With a Round
// open there is nothing to start: the agent reads the Frontier after
// the submit.
// -----
export const reopenFromPageSvc = (
  deps: ChefDeps,
  sessionId: string,
  id: string,
): Effect.Effect<{ id: string }, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    const session = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const rounds = yield* listRoundsEffect(deps.db, sessionId);
    const roundOpen = rounds.some((round) => !round.answers);
    if (session.helperId && !roundOpen) yield* requireWaitingSvc(deps, session);
    const reopened = yield* reopenDecisionSvc(deps, sessionId, id, null);
    const listening = session.helperId !== null || (yield* agentStateSvc(deps, session)) === "waiting";
    if (!roundOpen && listening) {
      const message = `The user reopened Decision ${id} in the page. Call get_frontier and ask it again.`;
      yield* deliverSvc(deps, session, "keep_going", session.helperId ? "" : message, message);
    }
    return reopened;
  });

export type WaitOutcome =
  | { status: "end_turn" }
  | { status: "waiting" }
  | { status: "action"; action: ChefActionValue; note: string; instructions: string };

export const waitForActionSvc = (
  deps: ChefDeps,
  sessionId: string,
): Effect.Effect<WaitOutcome, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    const session = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    // The helper starts the agent again for each Action.
    if (session.helperId) return { status: "end_turn" as const };
    const open = (yield* listRoundsEffect(deps.db, sessionId)).find((round) => !round.answers);
    if (open) {
      const message = `Round ${open.number} is still open. Call ask_round with round ${open.number} to wait for it.`;
      return yield* new Conflict({ message });
    }
    const deadline = Date.now() + deps.waitMs;
    // Longer than the wait, to cover the moment between this call and the next.
    yield* setListeningEffect(deps.db, sessionId, new Date(deadline + deps.pickupMs));
    yield* Effect.promise(() => deps.lines.changed(sessionId));
    while (true) {
      const left = deadline - Date.now();
      const changed = deps.lines.next(sessionId, Math.max(left, 0));
      const offered = yield* findActionEffect(deps.db, sessionId);
      if (offered && (yield* removeActionEffect(deps.db, sessionId, offered.actionId))) {
        yield* setListeningEffect(deps.db, sessionId, null);
        yield* Effect.promise(() => deps.lines.changed(sessionId));
        const kind = INSTRUCTIONS_FOR[offered.action];
        const instructions = yield* readInstructionsEffect(deps.db, deps.ownerPartyId, kind);
        return { status: "action" as const, action: offered.action, note: offered.note, instructions };
      }
      if (left <= 0) return { status: "waiting" as const };
      yield* Effect.promise(() => changed);
    }
  });
