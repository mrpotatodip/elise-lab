import type { ChefActionValue } from "@repo/contracts/chef";
import { chefSessions } from "@repo/db-elise/schema";
import { and, eq, gt, isNull, notInArray, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { ChefDb } from "#/deps";
import { type DbError, toDbError } from "#/errors";

const NO_ACTION = { actionId: null, actionKind: null, actionNote: null, listeningUntil: null };

export type SentAction = { actionId: string; action: ChefActionValue; note: string };

export type HelperTarget = { sessionId: string; helperId: string };

export const setUnderstoodEffect = (
  db: ChefDb,
  sessionId: string,
  understoodAt: Date | null,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.update(chefSessions).set({ understoodAt }).where(eq(chefSessions.id, sessionId)),
    catch: toDbError,
  });

export const setListeningEffect = (db: ChefDb, sessionId: string, listeningUntil: Date): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.update(chefSessions).set({ listeningUntil }).where(eq(chefSessions.id, sessionId)),
    catch: toDbError,
  });

export const offerActionEffect = (
  db: ChefDb,
  sessionId: string,
  { actionId, action, note }: SentAction,
  understoodAt: Date | null,
): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(chefSessions)
        .set({ actionId, actionKind: action, actionNote: note, understoodAt })
        .where(
          and(
            eq(chefSessions.id, sessionId),
            isNull(chefSessions.actionId),
            gt(chefSessions.listeningUntil, new Date()),
          ),
        )
        .returning({ id: chefSessions.id }),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.length > 0));

export const removeActionEffect = (db: ChefDb, sessionId: string, actionId: string): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(chefSessions)
        .set(NO_ACTION)
        .where(and(eq(chefSessions.id, sessionId), eq(chefSessions.actionId, actionId)))
        .returning({ id: chefSessions.id }),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.length > 0));

export const findActionEffect = (db: ChefDb, sessionId: string): Effect.Effect<SentAction | undefined, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ actionId: chefSessions.actionId, action: chefSessions.actionKind, note: chefSessions.actionNote })
        .from(chefSessions)
        .where(eq(chefSessions.id, sessionId)),
    catch: toDbError,
  }).pipe(
    Effect.map(([row]) =>
      row?.actionId && row.action ? { actionId: row.actionId, action: row.action, note: row.note ?? "" } : undefined,
    ),
  );

const ofHelper = ({ sessionId, helperId }: HelperTarget) =>
  and(eq(chefSessions.id, sessionId), eq(chefSessions.helperId, helperId));

export const claimJobEffect = (
  db: ChefDb,
  target: HelperTarget,
  understoodAt: Date | null,
): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(chefSessions)
        .set({ jobsRunning: 1, understoodAt })
        .where(and(ofHelper(target), eq(chefSessions.jobsRunning, 0)))
        .returning({ id: chefSessions.id }),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.length > 0));

export const countJobEffect = (
  db: ChefDb,
  target: HelperTarget,
  by: 1 | -1,
  succeeded = false,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(chefSessions)
        .set({
          jobsRunning: sql`greatest(${chefSessions.jobsRunning} + ${by}, 0)`,
          unconfirmedAnswers: succeeded
            ? sql`case when ${chefSessions.jobsRunning} <= 1 then null else ${chefSessions.unconfirmedAnswers} end`
            : undefined,
        })
        .where(ofHelper(target)),
    catch: toDbError,
  });

export const dropLostJobsEffect = (
  db: ChefDb,
  helperId: string,
  running: readonly string[],
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(chefSessions)
        .set({ jobsRunning: 0 })
        .where(
          and(
            eq(chefSessions.helperId, helperId),
            running.length > 0 ? notInArray(chefSessions.id, [...running]) : undefined,
          ),
        ),
    catch: toDbError,
  });
