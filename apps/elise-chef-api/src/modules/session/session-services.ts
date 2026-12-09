import type {
  ChefAnswer,
  ChefCodebase,
  ChefCodebaseSessions,
  ChefQuestion,
  ChefSession,
  SubmitChefRoundBody,
} from "@repo/contracts/chef";
import { Effect } from "effect";
import type { ChefDeps } from "#/deps";
import { Conflict, type DbError, Invalid, NotFound } from "#/errors";
import { listDecisionsEffect } from "#/modules/decision/decision-queries";
import { toChefDecision } from "#/modules/decision/decision-services";
import { readSessionDocsSvc } from "#/modules/doc/doc-services";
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
  | { status: "waiting"; round: number }
  | { status: "answered"; round: number; answers: readonly ChefAnswer[]; comment: string };

export const startSessionSvc = (
  deps: ChefDeps,
  codebase: ChefCodebase,
  topic: string,
): Effect.Effect<{ sessionId: string; url: string }, DbError> =>
  insertSessionEffect(deps.db, deps.ownerPartyId, codebase, topic).pipe(
    Effect.map((sessionId) => ({ sessionId, url: `${deps.webUrl}/sessions/${sessionId}` })),
  );

export const listSessionsSvc = (deps: ChefDeps): Effect.Effect<ChefCodebaseSessions[], DbError> =>
  listSessionsEffect(deps.db, deps.ownerPartyId);

export const readSessionSvc = (deps: ChefDeps, sessionId: string): Effect.Effect<ChefSession, NotFound | DbError> =>
  Effect.gen(function* () {
    const session = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const rounds = yield* listRoundsEffect(deps.db, sessionId);
    const decisions = yield* listDecisionsEffect(deps.db, sessionId);
    return {
      ...session,
      rounds: rounds.map(({ number, questions, answers, comment }) => ({ number, questions, answers, comment })),
      decisions: decisions.map(toChefDecision),
      docs: yield* readSessionDocsSvc(deps, sessionId),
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

const tellSessionSvc = (deps: ChefDeps, sessionId: string) => Effect.promise(() => deps.lines.changed(sessionId));

const awaitAnswersSvc = (
  deps: ChefDeps,
  sessionId: string,
  number: number,
): Effect.Effect<AskRoundOutcome, NotFound | DbError> =>
  Effect.gen(function* () {
    const deadline = Date.now() + deps.waitMs;
    while (true) {
      const left = deadline - Date.now();
      const changed = deps.lines.next(sessionId, Math.max(left, 0));
      const round = yield* findRoundSvc(deps, sessionId, number);
      if (round.answers) {
        return { status: "answered" as const, round: number, answers: round.answers, comment: round.comment };
      }
      if (left <= 0) return { status: "waiting" as const, round: number };
      yield* Effect.promise(() => changed);
    }
  });

export const askRoundSvc = (
  deps: ChefDeps,
  { sessionId, questions, round }: AskRoundRequest,
): Effect.Effect<AskRoundOutcome, NotFound | Conflict | Invalid | DbError> =>
  Effect.gen(function* () {
    yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    if ((questions === undefined) === (round === undefined)) {
      return yield* new Invalid({ message: "Send questions to ask a new Round, or round to keep waiting for one" });
    }
    const number = questions ? yield* askNewRoundSvc(deps, sessionId, questions) : round!;
    return yield* awaitAnswersSvc(deps, sessionId, number);
  });

export const submitRoundSvc = (
  deps: ChefDeps,
  sessionId: string,
  number: number,
  body: SubmitChefRoundBody,
): Effect.Effect<{ round: number }, NotFound | Conflict | Invalid | DbError> =>
  Effect.gen(function* () {
    yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const round = yield* findRoundSvc(deps, sessionId, number);
    const answered = new Set(body.answers.map((answer) => answer.id));
    const eachOnce =
      body.answers.length === round.questions.length && round.questions.every((question) => answered.has(question.id));
    if (!eachOnce) return yield* new Invalid({ message: "Every Question of the Round needs exactly one Answer" });
    yield* saveAnswersEffect(deps.db, sessionId, round, body);
    yield* tellSessionSvc(deps, sessionId);
    return { round: number };
  });
