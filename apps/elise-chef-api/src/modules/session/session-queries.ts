import type {
  ChefCodebase,
  ChefCodebaseSessions,
  ChefQuestion,
  ChefRound,
  SubmitChefRoundBody,
} from "@repo/contracts/chef";
import { chefAnswers, chefCodebases, chefQuestions, chefRounds, chefSessions } from "@repo/db-elise/schema";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import type { ChefDb } from "#/deps";
import { Conflict, type DbError, NotFound, pgCode, toDbError } from "#/errors";
import { answerDecisionsStatements, openDecisionsStatement } from "#/modules/decision/decision-queries";

export const upsertCodebaseEffect = (
  db: ChefDb,
  ownerPartyId: string,
  codebase: ChefCodebase,
): Effect.Effect<{ id: string; docsImportedAt: Date | null }, DbError> =>
  Effect.gen(function* () {
    const [saved] = yield* Effect.tryPromise({
      try: () =>
        db
          .insert(chefCodebases)
          .values({ ownerPartyId, ...codebase })
          .onConflictDoUpdate({
            target: [chefCodebases.ownerPartyId, chefCodebases.remote],
            set: { path: codebase.path },
          })
          .returning({ id: chefCodebases.id, docsImportedAt: chefCodebases.docsImportedAt }),
      catch: toDbError,
    });
    return saved;
  });

export const insertSessionEffect = (
  db: ChefDb,
  ownerPartyId: string,
  codebase: ChefCodebase,
  topic: string,
  helperId?: string,
): Effect.Effect<string, DbError> =>
  Effect.gen(function* () {
    const { id: codebaseId } = yield* upsertCodebaseEffect(db, ownerPartyId, codebase);
    const [session] = yield* Effect.tryPromise({
      try: () =>
        db
          .insert(chefSessions)
          .values({ ownerPartyId, codebaseId, topic, helperId, path: codebase.path })
          .returning({ id: chefSessions.id }),
      catch: toDbError,
    });
    return session.id;
  });

export type StoredSession = {
  id: string;
  topic: string;
  codebase: ChefCodebase;
  helperId: string | null;
  agentError: string | null;
  understoodAt: Date | null;
  jobsRunning: number;
  unconfirmedAnswers: string | null;
  listeningUntil: Date | null;
  importError: string | null;
};

export const setImportErrorEffect = (
  db: ChefDb,
  sessionId: string,
  importError: string | null,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.update(chefSessions).set({ importError }).where(eq(chefSessions.id, sessionId)),
    catch: toDbError,
  });

export const findSessionEffect = (
  db: ChefDb,
  ownerPartyId: string,
  sessionId: string,
): Effect.Effect<StoredSession, NotFound | DbError> =>
  Effect.gen(function* () {
    const [row] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            id: chefSessions.id,
            topic: chefSessions.topic,
            helperId: chefSessions.helperId,
            agentError: chefSessions.agentError,
            understoodAt: chefSessions.understoodAt,
            jobsRunning: chefSessions.jobsRunning,
            unconfirmedAnswers: chefSessions.unconfirmedAnswers,
            listeningUntil: chefSessions.listeningUntil,
            importError: chefSessions.importError,
            remote: chefCodebases.remote,
            path: chefSessions.path,
          })
          .from(chefSessions)
          .innerJoin(chefCodebases, eq(chefCodebases.id, chefSessions.codebaseId))
          .where(and(eq(chefSessions.id, sessionId), eq(chefSessions.ownerPartyId, ownerPartyId))),
      catch: toDbError,
    });
    if (!row) return yield* new NotFound({ message: "No such Session" });
    const { remote, path, ...session } = row;
    return { ...session, codebase: { remote, path } };
  });

export const setAgentErrorEffect = (
  db: ChefDb,
  { sessionId, helperId }: { sessionId: string; helperId: string },
  agentError: string | null,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(chefSessions)
        .set({ agentError })
        .where(and(eq(chefSessions.id, sessionId), eq(chefSessions.helperId, helperId))),
    catch: toDbError,
  });

export const listSessionsEffect = (db: ChefDb, ownerPartyId: string): Effect.Effect<ChefCodebaseSessions[], DbError> =>
  Effect.gen(function* () {
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ session: chefSessions, codebase: chefCodebases, openRound: chefRounds.number })
          .from(chefSessions)
          .innerJoin(chefCodebases, eq(chefCodebases.id, chefSessions.codebaseId))
          .leftJoin(chefRounds, and(eq(chefRounds.sessionId, chefSessions.id), isNull(chefRounds.submittedAt)))
          .where(eq(chefSessions.ownerPartyId, ownerPartyId))
          .orderBy(desc(chefSessions.createdAt)),
      catch: toDbError,
    });
    return [...Map.groupBy(rows, (row) => row.codebase.id).values()].map((group) => ({
      remote: group[0].codebase.remote,
      path: group[0].codebase.path,
      sessions: group.map(({ session, openRound }) => ({
        id: session.id,
        topic: session.topic,
        createdAt: session.createdAt.toISOString(),
        openRound,
      })),
    }));
  });

export type StoredRound = ChefRound & { id: string; questionIds: Map<string, string> };

export const listRoundsEffect = (db: ChefDb, sessionId: string): Effect.Effect<StoredRound[], DbError> =>
  Effect.gen(function* () {
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ round: chefRounds, question: chefQuestions, answer: chefAnswers })
          .from(chefRounds)
          .innerJoin(chefQuestions, eq(chefQuestions.roundId, chefRounds.id))
          .leftJoin(chefAnswers, eq(chefAnswers.questionId, chefQuestions.id))
          .where(eq(chefRounds.sessionId, sessionId))
          .orderBy(asc(chefRounds.number), asc(chefQuestions.position)),
      catch: toDbError,
    });
    return [...Map.groupBy(rows, (row) => row.round.id).values()].map((group) => {
      const { round } = group[0];
      return {
        id: round.id,
        number: round.number,
        comment: round.comment,
        questionIds: new Map(group.map(({ question }) => [question.key, question.id])),
        questions: group.map(({ question }) => ({
          id: question.key,
          title: question.title,
          body: question.body ?? undefined,
          recommendation: question.recommendation,
        })),
        answers: round.submittedAt
          ? group.flatMap(({ question, answer }) =>
              answer
                ? [
                    {
                      id: question.key,
                      kind: answer.kind,
                      text: answer.text ?? undefined,
                      note: answer.note ?? undefined,
                    },
                  ]
                : [],
            )
          : null,
      };
    });
  });

export const insertRoundEffect = (
  db: ChefDb,
  sessionId: string,
  number: number,
  questions: readonly ChefQuestion[],
): Effect.Effect<void, Conflict | DbError> => {
  const roundId = crypto.randomUUID();
  return Effect.tryPromise({
    try: () =>
      db.batch([
        db.insert(chefRounds).values({ id: roundId, sessionId, number }),
        db
          .insert(chefQuestions)
          .values(questions.map(({ id, ...question }, position) => ({ ...question, roundId, key: id, position }))),
        openDecisionsStatement(db, sessionId, questions),
        db.update(chefSessions).set({ understoodAt: null }).where(eq(chefSessions.id, sessionId)),
      ]),
    catch: (cause) =>
      pgCode(cause) === "23505"
        ? new Conflict({ message: "Another Round of this Session was asked at the same time" })
        : toDbError(cause),
  });
};

export const saveAnswersEffect = (
  db: ChefDb,
  sessionId: string,
  round: StoredRound,
  { answers, comment }: SubmitChefRoundBody,
  unconfirmedAnswers: string | null,
): Effect.Effect<void, Conflict | DbError> =>
  Effect.tryPromise({
    try: () =>
      db.batch([
        db.update(chefRounds).set({ comment, submittedAt: new Date() }).where(eq(chefRounds.id, round.id)),
        db.update(chefSessions).set({ unconfirmedAnswers }).where(eq(chefSessions.id, sessionId)),
        db.insert(chefAnswers).values(
          answers.map(({ id, kind, text, note }) => ({
            questionId: round.questionIds.get(id)!,
            kind,
            text,
            note,
          })),
        ),
        ...answerDecisionsStatements(db, sessionId, round.questionIds, answers),
      ]),
    catch: (cause) =>
      pgCode(cause) === "23505" ? new Conflict({ message: "This Round is already submitted" }) : toDbError(cause),
  });
