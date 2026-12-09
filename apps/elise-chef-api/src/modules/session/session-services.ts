import type {
  ChefAnswer,
  ChefCodebase,
  ChefCodebaseSessions,
  ChefQuestion,
  ChefSession,
  StartChefSessionBody,
  SubmitChefRoundBody,
} from "@repo/contracts/chef";
import { Effect, Option } from "effect";
import type { ChefDeps } from "#/deps";
import { Conflict, type DbError, Invalid, NotFound } from "#/errors";
import { agentStateSvc } from "#/modules/action/action-services";
import { listDecisionsEffect } from "#/modules/decision/decision-queries";
import { listRevisionsEffect } from "#/modules/spec/spec-queries";
import { toRevision } from "#/modules/spec/spec-services";
import { actionsFor, isUnderstood } from "#/modules/spec/utils/understanding";
import { readTicketsSvc } from "#/modules/ticket/ticket-services";
import { toChefDecision } from "#/modules/decision/decision-services";
import { readSessionDocsSvc } from "#/modules/doc/doc-services";
import { findHelperEffect } from "#/modules/helper/helper-queries";
import { requireAgentSvc, sendJobSvc } from "#/modules/helper/helper-services";
import { readInstructionsEffect } from "#/modules/instructions/instructions-queries";
import { tellSessionSvc, untilChangedSvc } from "#/modules/line/line-services";
import {
  findSessionEffect,
  insertRoundEffect,
  insertSessionEffect,
  listRoundsEffect,
  listSessionsEffect,
  saveAnswersEffect,
} from "./session-queries";

export type AskRoundRequest = {
  sessionId: string;
  questions?: readonly ChefQuestion[];
  round?: number;
};

export type AskRoundOutcome =
  | { status: "asked"; round: number }
  | { status: "waiting"; round: number }
  | { status: "answered"; round: number; answers: readonly ChefAnswer[]; comment: string };

export const startSessionSvc = (
  deps: ChefDeps,
  codebase: ChefCodebase,
  topic: string,
): Effect.Effect<{ sessionId: string; url: string; instructions: string }, DbError> =>
  Effect.gen(function* () {
    const sessionId = yield* insertSessionEffect(deps.db, deps.ownerPartyId, codebase, topic);
    const instructions = yield* readInstructionsEffect(deps.db, deps.ownerPartyId, "grill");
    return { sessionId, url: `${deps.webUrl}/sessions/${sessionId}`, instructions };
  });

export const startHelperSessionSvc = (
  deps: ChefDeps,
  { helperId, path, topic }: StartChefSessionBody,
): Effect.Effect<{ sessionId: string }, NotFound | Conflict | Invalid | DbError> =>
  Effect.gen(function* () {
    const helper = yield* findHelperEffect(deps.db, deps.ownerPartyId, helperId);
    if (!helper) return yield* new NotFound({ message: "No such agent" });
    const codebase = helper.checkouts.find((checkout) => checkout.path === path);
    if (!codebase) return yield* new Invalid({ message: "The agent did not report that folder as a Codebase" });
    yield* requireAgentSvc(deps, helperId, codebase);
    const sessionId = yield* insertSessionEffect(deps.db, deps.ownerPartyId, codebase, topic, helperId);
    const message = [
      `Chef Session ${sessionId}. Topic: ${topic}`,
      "The Session is already started, so don't call start_session. Ask the first Round with ask_round.",
    ].join("\n");
    yield* sendJobSvc(deps, { helperId, sessionId, resume: false, codebase, message });
    return { sessionId };
  });

export const listSessionsSvc = (deps: ChefDeps): Effect.Effect<ChefCodebaseSessions[], DbError> =>
  listSessionsEffect(deps.db, deps.ownerPartyId);

export const readSessionSvc = (deps: ChefDeps, sessionId: string): Effect.Effect<ChefSession, NotFound | DbError> =>
  Effect.gen(function* () {
    const session = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const rounds = yield* listRoundsEffect(deps.db, sessionId);
    const decisions = yield* listDecisionsEffect(deps.db, sessionId);
    const revisions = yield* listRevisionsEffect(deps.db, sessionId);
    const { understoodAt } = session;
    const roundOpen = rounds.some((round) => !round.answers);
    const state = { asked: rounds.length > 0, roundOpen, decisions, understoodAt, latest: revisions[0] };
    const agent = yield* agentStateSvc(deps, session);
    return {
      ...session,
      rounds: rounds.map(({ number, questions, answers, comment }) => ({ number, questions, answers, comment })),
      decisions: decisions.map(toChefDecision),
      docs: yield* readSessionDocsSvc(deps, sessionId),
      agent,
      answersUnconfirmed: session.unconfirmedAnswers !== null && agent !== "working",
      understood: isUnderstood(understoodAt, decisions),
      actions: actionsFor(state),
      specs: revisions.map(toRevision),
      tickets: yield* readTicketsSvc(deps, sessionId, revisions),
    };
  });

const findRoundSvc = (deps: ChefDeps, sessionId: string, number: number) =>
  Effect.gen(function* () {
    const rounds = yield* listRoundsEffect(deps.db, sessionId);
    const round = rounds.find((candidate) => candidate.number === number);
    if (!round) return yield* new NotFound({ message: `The Session has no Round ${number}` });
    return round;
  });

const askNewRoundSvc = (deps: ChefDeps, sessionId: string, questions: readonly ChefQuestion[]) =>
  Effect.gen(function* () {
    const rounds = yield* listRoundsEffect(deps.db, sessionId);
    const open = rounds.find((round) => !round.answers);
    if (open) {
      const message = `Round ${open.number} is still open. Call ask_round with round ${open.number} to wait for it.`;
      return yield* new Conflict({ message });
    }
    const number = rounds.length + 1;
    yield* insertRoundEffect(deps.db, sessionId, number, questions);
    yield* tellSessionSvc(deps, sessionId);
    return number;
  });

const awaitAnswersSvc = (
  deps: ChefDeps,
  sessionId: string,
  number: number,
  byHelper: boolean,
): Effect.Effect<AskRoundOutcome, NotFound | DbError> => {
  const look = findRoundSvc(deps, sessionId, number).pipe(
    Effect.map(({ answers, comment }): Option.Option<AskRoundOutcome> => {
      if (answers) return Option.some({ status: "answered" as const, round: number, answers, comment });
      return byHelper ? Option.some({ status: "asked" as const, round: number }) : Option.none();
    }),
  );
  return untilChangedSvc(deps, sessionId, deps.waitMs, look).pipe(
    Effect.map(Option.getOrElse((): AskRoundOutcome => ({ status: "waiting", round: number }))),
  );
};

export const askRoundSvc = (
  deps: ChefDeps,
  { sessionId, questions, round }: AskRoundRequest,
): Effect.Effect<AskRoundOutcome, NotFound | Conflict | Invalid | DbError> =>
  Effect.gen(function* () {
    const session = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    if ((questions === undefined) === (round === undefined)) {
      return yield* new Invalid({ message: "Send questions to ask a new Round, or round to keep waiting for one" });
    }
    const number = questions ? yield* askNewRoundSvc(deps, sessionId, questions) : round!;
    return yield* awaitAnswersSvc(deps, sessionId, number, session.helperId !== null);
  });

export const submitRoundSvc = (
  deps: ChefDeps,
  sessionId: string,
  number: number,
  body: SubmitChefRoundBody,
): Effect.Effect<{ round: number }, NotFound | Conflict | Invalid | DbError> =>
  Effect.gen(function* () {
    const { helperId, codebase } = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const round = yield* findRoundSvc(deps, sessionId, number);
    const answered = new Set(body.answers.map((answer) => answer.id));
    const eachOnce =
      body.answers.length === round.questions.length && round.questions.every((question) => answered.has(question.id));
    if (!eachOnce) return yield* new Invalid({ message: "Every Question of the Round needs exactly one Answer" });
    if (helperId) yield* requireAgentSvc(deps, helperId, codebase);
    const message = [
      `The user submitted Round ${number} of Chef Session ${sessionId}:`,
      JSON.stringify({ answers: body.answers, comment: body.comment }),
    ].join("\n");
    yield* saveAnswersEffect(deps.db, sessionId, round, body, helperId ? message : null);
    if (helperId) yield* sendJobSvc(deps, { helperId, sessionId, resume: true, codebase, message });
    yield* tellSessionSvc(deps, sessionId);
    return { round: number };
  });
