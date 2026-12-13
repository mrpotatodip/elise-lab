import type { ChefCriterion, ChefTicketStatusValue } from "@repo/contracts/chef";
import {
  chefDecisions,
  chefSpecRevisions,
  chefTicketCriteria,
  chefTicketDecisions,
  chefTicketDependencies,
  chefTickets,
} from "@repo/db-elise/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import { Effect } from "effect";
import type { ChefDb } from "#/deps";
import { type Conflict, type DbError, takenAtOnce, toDbError } from "#/errors";

const byKey = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

export type StoredTicket = {
  rowId: string;
  number: number;
  revision: number;
  title: string;
  description: string;
  status: ChefTicketStatusValue;
  branch: string | null;
  pullRequest: string | null;
  byHand: boolean;
  blockedBy: number[];
  decisions: string[];
  criteria: ChefCriterion[];
};

export const listTicketsEffect = (db: ChefDb, sessionId: string): Effect.Effect<StoredTicket[], DbError> =>
  Effect.gen(function* () {
    const rows = yield* Effect.tryPromise({
      try: () =>
        db.select().from(chefTickets).where(eq(chefTickets.sessionId, sessionId)).orderBy(asc(chefTickets.number)),
      catch: toDbError,
    });
    if (rows.length === 0) return [];
    const ids = rows.map(({ id }) => id);
    const edges = yield* Effect.tryPromise({
      try: () => db.select().from(chefTicketDependencies).where(inArray(chefTicketDependencies.ticketId, ids)),
      catch: toDbError,
    });
    const criteria = yield* Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(chefTicketCriteria)
          .where(inArray(chefTicketCriteria.ticketId, ids))
          .orderBy(asc(chefTicketCriteria.number)),
      catch: toDbError,
    });
    const links = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ ticketId: chefTicketDecisions.ticketId, key: chefDecisions.key })
          .from(chefTicketDecisions)
          .innerJoin(chefDecisions, eq(chefDecisions.id, chefTicketDecisions.decisionId))
          .where(inArray(chefTicketDecisions.ticketId, ids)),
      catch: toDbError,
    });
    const numberOf = new Map(rows.map(({ id, number }) => [id, number]));
    return rows.map(({ id, number, revision, title, description, status, branch, pullRequest, byHand }) => ({
      rowId: id,
      number,
      revision,
      title,
      description,
      status,
      branch,
      pullRequest,
      byHand,
      blockedBy: edges
        .filter((edge) => edge.ticketId === id)
        .map((edge) => numberOf.get(edge.dependsOnId)!)
        .toSorted((a, b) => a - b),
      decisions: links
        .filter((link) => link.ticketId === id)
        .map((link) => link.key)
        .toSorted(byKey),
      criteria: criteria
        .filter((criterion) => criterion.ticketId === id)
        .map((criterion) => ({ number: criterion.number, text: criterion.text, met: criterion.met })),
    }));
  });

export type TicketDraft = {
  rowId: string;
  isNew: boolean;
  number: number;
  title: string;
  description: string;
  criteria: readonly string[];
  blockedByIds: string[];
  decisionIds: string[];
};

export const saveTicketsEffect = (
  db: ChefDb,
  sessionId: string,
  revision: number,
  drafts: readonly TicketDraft[],
): Effect.Effect<void, Conflict | DbError> => {
  const written = drafts.map(({ rowId }) => rowId);
  const rows = drafts.map(({ rowId, isNew, number, title, description }) =>
    isNew
      ? db.insert(chefTickets).values({ id: rowId, sessionId, number, revision, title, description })
      : db.update(chefTickets).set({ revision, title, description }).where(eq(chefTickets.id, rowId)),
  );
  const links = drafts.flatMap(({ rowId, criteria, blockedByIds, decisionIds }) => [
    db.insert(chefTicketCriteria).values(criteria.map((text, index) => ({ ticketId: rowId, number: index + 1, text }))),
    ...(blockedByIds.length > 0
      ? [
          db
            .insert(chefTicketDependencies)
            .values(blockedByIds.map((dependsOnId) => ({ ticketId: rowId, dependsOnId }))),
        ]
      : []),
    ...(decisionIds.length > 0
      ? [db.insert(chefTicketDecisions).values(decisionIds.map((decisionId) => ({ ticketId: rowId, decisionId })))]
      : []),
  ]);
  const ticketsWritten = db
    .update(chefSpecRevisions)
    .set({ ticketsWritten: true })
    .where(and(eq(chefSpecRevisions.sessionId, sessionId), eq(chefSpecRevisions.number, revision)));
  return Effect.tryPromise({
    try: () =>
      db.batch([
        ticketsWritten,
        ...rows,
        db.delete(chefTicketCriteria).where(inArray(chefTicketCriteria.ticketId, written)),
        db.delete(chefTicketDependencies).where(inArray(chefTicketDependencies.ticketId, written)),
        db.delete(chefTicketDecisions).where(inArray(chefTicketDecisions.ticketId, written)),
        ...links,
      ]),
    catch: takenAtOnce,
  });
};

export const addTicketEffect = (
  db: ChefDb,
  sessionId: string,
  revision: number,
  draft: Omit<TicketDraft, "isNew">,
): Effect.Effect<void, Conflict | DbError> => {
  const { rowId, number, title, description, criteria, blockedByIds, decisionIds } = draft;
  return Effect.tryPromise({
    try: () =>
      db.batch([
        db.insert(chefTickets).values({ id: rowId, sessionId, number, revision, title, description, byHand: true }),
        db
          .insert(chefTicketCriteria)
          .values(criteria.map((text, index) => ({ ticketId: rowId, number: index + 1, text }))),
        ...(blockedByIds.length > 0
          ? [
              db
                .insert(chefTicketDependencies)
                .values(blockedByIds.map((dependsOnId) => ({ ticketId: rowId, dependsOnId }))),
            ]
          : []),
        ...(decisionIds.length > 0
          ? [db.insert(chefTicketDecisions).values(decisionIds.map((decisionId) => ({ ticketId: rowId, decisionId })))]
          : []),
      ]),
    catch: takenAtOnce,
  });
};

export const startTicketEffect = (db: ChefDb, rowId: string, branch: string): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.update(chefTickets).set({ status: "in_progress", branch }).where(eq(chefTickets.id, rowId)),
    catch: toDbError,
  });

export const finishTicketEffect = (
  db: ChefDb,
  rowId: string,
  change: { status: ChefTicketStatusValue; pullRequest: string | null },
  criteria: readonly { number: number; met: boolean }[],
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db.batch([
        db.update(chefTickets).set(change).where(eq(chefTickets.id, rowId)),
        ...criteria.map(({ number, met }) =>
          db
            .update(chefTicketCriteria)
            .set({ met })
            .where(and(eq(chefTicketCriteria.ticketId, rowId), eq(chefTicketCriteria.number, number))),
        ),
      ]),
    catch: toDbError,
  });
