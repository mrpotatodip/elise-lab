import type {
  ChefActionBody,
  ChefActionValue,
  ChefAgentStateValue,
  ChefDecision,
  ChefInstructionsKindValue,
} from "@repo/contracts/chef";
import { Effect, Option } from "effect";
import type { ChefDeps } from "#/deps";
import { Conflict, type DbError, type NotFound } from "#/errors";
import { listDecisionsEffect } from "#/modules/decision/decision-queries";
import { reopenDecisionSvc } from "#/modules/decision/decision-services";
import { requireAgentSvc, sendJobSvc } from "#/modules/helper/helper-services";
import { readInstructionsEffect } from "#/modules/instructions/instructions-queries";
import { helperConnectedSvc, tellSessionSvc, untilChangedSvc } from "#/modules/line/line-services";
import {
  findSessionEffect,
  listRoundsEffect,
  type StoredRound,
  type StoredSession,
} from "#/modules/session/session-queries";
import { listRevisionsEffect } from "#/modules/spec/spec-queries";
import { actionsFor } from "#/modules/spec/utils/understanding";
import {
  claimJobEffect,
  findActionEffect,
  offerActionEffect,
  removeActionEffect,
  type SentAction,
  setListeningEffect,
  setUnderstoodEffect,
} from "./action-queries";

const INSTRUCTIONS_FOR: Record<ChefActionValue, ChefInstructionsKindValue> = {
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

const reopenedMessage = (ids: readonly string[]) =>
  `The user reopened Decision ${ids.join(", ")} in the page. Call get_frontier and ask again.`;

const reopenedIds = (rounds: readonly StoredRound[], decisions: readonly ChefDecision[]) => {
  const answered = new Set(
    rounds.flatMap((round) => (round.answers ?? []).filter(({ kind }) => kind !== "defer").map(({ id }) => id)),
  );
  return decisions.filter(({ id, state }) => state === "open" && answered.has(id)).map(({ id }) => id);
};

export const agentStateSvc = (deps: ChefDeps, session: StoredSession): Effect.Effect<ChefAgentStateValue> =>
  Effect.gen(function* () {
    const { helperId, jobsRunning, listeningUntil } = session;
    if (!helperId) return listeningUntil && listeningUntil.getTime() > Date.now() ? "waiting" : "none";
    if (!(yield* helperConnectedSvc(deps, helperId))) return "disconnected";
    return jobsRunning > 0 ? "working" : "waiting";
  });

const requireWaitingSvc = (deps: ChefDeps, session: StoredSession) =>
  Effect.gen(function* () {
    const state = yield* agentStateSvc(deps, session);
    if (state !== "waiting") return yield* new Conflict({ message: NOT_WAITING[state] });
    if (session.helperId) yield* requireAgentSvc(deps, session.helperId, session.codebase);
  });

type Delivery = {
  action: ChefActionValue;
  note: string;
  understoodAt: Date | null;
  message?: string;
};

type Delivered = "delivered" | "taken_by_another" | "not_picked_up";

const handOverSvc = (
  deps: ChefDeps,
  sessionId: string,
  sent: SentAction,
  understoodAt: Date | null,
): Effect.Effect<Delivered, DbError> =>
  Effect.gen(function* () {
    if (!(yield* offerActionEffect(deps.db, sessionId, sent, understoodAt))) return "taken_by_another" as const;
    yield* tellSessionSvc(deps, sessionId);
    const pickedUp = findActionEffect(deps.db, sessionId).pipe(
      Effect.map((offered) => (offered?.actionId === sent.actionId ? Option.none() : Option.some(true))),
    );
    if (Option.isSome(yield* untilChangedSvc(deps, sessionId, deps.pickupMs, pickedUp))) return "delivered" as const;
    const withdrawn = yield* removeActionEffect(deps.db, sessionId, sent.actionId);
    return withdrawn ? ("not_picked_up" as const) : ("delivered" as const);
  });

const startJobSvc = (
  deps: ChefDeps,
  session: StoredSession,
  helperId: string,
  { action, note, understoodAt, message = JOB_MESSAGE[action] }: Delivery,
): Effect.Effect<Delivered, NotFound | DbError> =>
  Effect.gen(function* () {
    const { id: sessionId, codebase, unconfirmedAnswers } = session;
    if (!(yield* claimJobEffect(deps.db, { sessionId, helperId }, understoodAt))) return "taken_by_another" as const;
    const lines = [
      `Chef Session ${sessionId}. ${message}`,
      ...(note ? [`Their note: ${note}`] : []),
      ...(unconfirmedAnswers ? ["You may not have received this yet:", unconfirmedAnswers] : []),
    ];
    const sent = yield* sendJobSvc(deps, {
      helperId,
      sessionId,
      codebase,
      resume: true,
      message: lines.join("\n"),
      kind: INSTRUCTIONS_FOR[action],
      claimed: true,
    });
    return sent ? ("delivered" as const) : ("not_picked_up" as const);
  });

const deliverSvc = (
  deps: ChefDeps,
  session: StoredSession,
  delivery: Delivery,
): Effect.Effect<Delivered, NotFound | DbError> => {
  const { id: sessionId, helperId } = session;
  if (helperId) return startJobSvc(deps, session, helperId, delivery);
  const { action, note, understoodAt } = delivery;
  return handOverSvc(deps, sessionId, { actionId: crypto.randomUUID(), action, note }, understoodAt);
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
    const understoodAt = { make_spec: new Date(), make_tickets: session.understoodAt, keep_going: null }[action];
    const reopened = reopenedIds(rounds, decisions);
    const message = reopened.length > 0 ? `${JOB_MESSAGE[action]} ${reopenedMessage(reopened)}` : undefined;
    const delivered = yield* deliverSvc(deps, session, { action, note: note.trim(), understoodAt, message });
    if (delivered === "not_picked_up") yield* setUnderstoodEffect(deps.db, sessionId, session.understoodAt);
    yield* tellSessionSvc(deps, sessionId);
    if (delivered !== "delivered") {
      return yield* new Conflict({ message: session.helperId ? NOT_WAITING.working : NOT_WAITING.none });
    }
    return { action };
  });

export const reopenFromPageSvc = (
  deps: ChefDeps,
  sessionId: string,
  id: string,
): Effect.Effect<{ id: string }, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    const session = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const rounds = yield* listRoundsEffect(deps.db, sessionId);
    const roundOpen = rounds.some((round) => !round.answers);
    const agent = yield* agentStateSvc(deps, session);
    if (session.helperId && !roundOpen && agent !== "disconnected") yield* requireWaitingSvc(deps, session);
    const reopened = yield* reopenDecisionSvc(deps, sessionId, id, null);
    if (!roundOpen && agent === "waiting") {
      const message = reopenedMessage([id]);
      const note = session.helperId ? "" : message;
      yield* deliverSvc(deps, session, { action: "keep_going", note, understoodAt: null, message });
    }
    return reopened;
  });

export type WaitOutcome =
  | { status: "end_turn" }
  | { status: "waiting" }
  | { status: "action"; action: ChefActionValue; note: string; instructions: string };

const takeActionSvc = (deps: ChefDeps, sessionId: string) =>
  Effect.gen(function* () {
    const offered = yield* findActionEffect(deps.db, sessionId);
    if (!offered || !(yield* removeActionEffect(deps.db, sessionId, offered.actionId))) {
      return Option.none<SentAction>();
    }
    return Option.some(offered);
  });

export const waitForActionSvc = (
  deps: ChefDeps,
  sessionId: string,
): Effect.Effect<WaitOutcome, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    const session = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    if (session.helperId) return { status: "end_turn" as const };
    const open = (yield* listRoundsEffect(deps.db, sessionId)).find((round) => !round.answers);
    if (open) {
      const message = `Round ${open.number} is still open. Call ask_round with round ${open.number} to wait for it.`;
      return yield* new Conflict({ message });
    }
    const listeningUntil = new Date(Date.now() + deps.waitMs + deps.pickupMs);
    yield* setListeningEffect(deps.db, sessionId, listeningUntil);
    yield* tellSessionSvc(deps, sessionId);
    const taken = yield* untilChangedSvc(deps, sessionId, deps.waitMs, takeActionSvc(deps, sessionId));
    if (Option.isNone(taken)) return { status: "waiting" as const };
    yield* tellSessionSvc(deps, sessionId);
    const { action, note } = taken.value;
    const instructions = yield* readInstructionsEffect(deps.db, deps.ownerPartyId, INSTRUCTIONS_FOR[action]);
    return { status: "action" as const, action, note, instructions };
  });
