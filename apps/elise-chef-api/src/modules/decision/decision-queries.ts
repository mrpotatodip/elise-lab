import type { ChefDecision, ChefQuestion, SubmitChefRoundBody } from "@repo/contracts/chef";
import {
  chefAnswers,
  chefDecisionDependencies,
  chefDecisions,
  chefQuestions,
  chefRounds,
  chefSessions,
} from "@repo/db-elise/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import { Effect } from "effect";
import type { ChefDb } from "#/deps";
import { DbError } from "#/errors";

const toDbError = (cause: unknown) => new DbError({ cause });
const byKey = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

export const openDecisionsStatement = (db: ChefDb, sessionId: string, questions: readonly ChefQuestion[]) =>
  db
    .insert(chefDecisions)
    .values(questions.map(({ id, title }) => ({ sessionId, key: id, title })))
    .onConflictDoNothing();

export const answerDecisionsStatements = (
  db: ChefDb,
  sessionId: string,
  questionIds: Map<string, string>,
  answers: SubmitChefRoundBody["answers"],
) =>
  answers.map(({ id, kind }) =>
    db
      .update(chefDecisions)
      .set({
        state: kind === "defer" ? "deferred" : "settled",
        answerQuestionId: kind === "defer" ? null : questionIds.get(id)!,
        reopenReason: null,
      })
      .where(and(eq(chefDecisions.sessionId, sessionId), eq(chefDecisions.key, id))),
  );

export const saveDecisionEffect = (
  db: ChefDb,
  sessionId: string,
  key: string,
  title: string,
  dependsOnIds: readonly string[],
): Effect.Effect<void, DbError> =>
  Effect.gen(function* () {
    const [{ id }] = yield* Effect.tryPromise({
      try: () =>
        db
          .insert(chefDecisions)
          .values({ sessionId, key, title })
          .onConflictDoUpdate({ target: [chefDecisions.sessionId, chefDecisions.key], set: { title } })
          .returning({ id: chefDecisions.id }),
      catch: toDbError,
    });
    const clear = db.delete(chefDecisionDependencies).where(eq(chefDecisionDependencies.decisionId, id));
    const edges = dependsOnIds.map((dependsOnId) => ({ decisionId: id, dependsOnId }));
    const add = edges.length > 0 ? [db.insert(chefDecisionDependencies).values(edges)] : [];
    yield* Effect.tryPromise({ try: () => db.batch([clear, ...add]), catch: toDbError });
  });

export const reopenDecisionEffect = (
  db: ChefDb,
  sessionId: string,
  rowId: string,
  underRowIds: string[],
  reason: string | null,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db.batch([
        db
          .update(chefDecisions)
          .set({ state: "open", answerQuestionId: null, reopenReason: reason })
          .where(eq(chefDecisions.id, rowId)),
        db
          .update(chefDecisions)
          .set({ state: "to_check" })
          .where(and(inArray(chefDecisions.id, underRowIds), eq(chefDecisions.state, "settled"))),
        db.update(chefSessions).set({ understoodAt: null }).where(eq(chefSessions.id, sessionId)),
      ]),
    catch: toDbError,
  });

// comment is what the user said on the Round that settled it.
export type StoredDecision = ChefDecision & { rowId: string; comment: string };

const answerOf = (
  question: typeof chefQuestions.$inferSelect | null,
  answer: typeof chefAnswers.$inferSelect | null,
): ChefDecision["answer"] => {
  if (!question || !answer || answer.kind === "defer") return null;
  return {
    kind: answer.kind,
    text: answer.kind === "own" ? (answer.text ?? "") : question.recommendation,
    note: answer.note ?? undefined,
  };
};

export const listDecisionsEffect = (db: ChefDb, sessionId: string): Effect.Effect<StoredDecision[], DbError> =>
  Effect.gen(function* () {
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ decision: chefDecisions, question: chefQuestions, answer: chefAnswers, round: chefRounds })
          .from(chefDecisions)
          .leftJoin(chefQuestions, eq(chefQuestions.id, chefDecisions.answerQuestionId))
          .leftJoin(chefAnswers, eq(chefAnswers.questionId, chefQuestions.id))
          .leftJoin(chefRounds, eq(chefRounds.id, chefQuestions.roundId))
          .where(eq(chefDecisions.sessionId, sessionId))
          .orderBy(asc(chefDecisions.createdAt)),
      catch: toDbError,
    });
    const edges = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            decisionId: chefDecisionDependencies.decisionId,
            dependsOnId: chefDecisionDependencies.dependsOnId,
          })
          .from(chefDecisionDependencies)
          .innerJoin(chefDecisions, eq(chefDecisions.id, chefDecisionDependencies.decisionId))
          .where(eq(chefDecisions.sessionId, sessionId)),
      catch: toDbError,
    });
    const keyOf = new Map(rows.map(({ decision }) => [decision.id, decision.key]));
    return rows
      .toSorted(
        (a, b) =>
          a.decision.createdAt.getTime() - b.decision.createdAt.getTime() || byKey(a.decision.key, b.decision.key),
      )
      .map(({ decision, question, answer, round }) => ({
        rowId: decision.id,
        comment: round?.comment ?? "",
        id: decision.key,
        title: decision.title,
        state: decision.state,
        dependsOn: edges
          .filter((edge) => edge.decisionId === decision.id)
          .map((edge) => keyOf.get(edge.dependsOnId)!)
          .toSorted(byKey),
        answer: answerOf(question, answer),
        reopenReason: decision.reopenReason,
      }));
  });
