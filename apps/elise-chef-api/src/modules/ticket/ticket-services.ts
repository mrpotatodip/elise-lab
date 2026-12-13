import {
  CHEF_TICKETS_MAX,
  type AddChefTicketBody,
  type ChefSpecRevision,
  type ChefTicket,
  type ChefTicketStatusValue,
} from "@repo/contracts/chef";
import { Effect } from "effect";
import type { ChefDeps } from "#/deps";
import { Conflict, type DbError, Invalid, NotFound } from "#/errors";
import { listDecisionsEffect } from "#/modules/decision/decision-queries";
import { tellSessionSvc } from "#/modules/line/line-services";
import { findSessionEffect } from "#/modules/session/session-queries";
import { listRevisionsEffect } from "#/modules/spec/spec-queries";
import { isCurrent, isUnderstood } from "#/modules/spec/utils/understanding";
import {
  addTicketEffect,
  finishTicketEffect,
  listTicketsEffect,
  saveTicketsEffect,
  startTicketEffect,
} from "./ticket-queries";
import { loopedTicket, toChefTickets } from "./utils/ticket-graph";

export const readTicketsSvc = (
  deps: ChefDeps,
  sessionId: string,
  revisions: readonly ChefSpecRevision[],
): Effect.Effect<ChefTicket[], DbError> =>
  listTicketsEffect(deps.db, sessionId).pipe(Effect.map((tickets) => toChefTickets(tickets, revisions)));

export const listTicketsSvc = (
  deps: ChefDeps,
  sessionId: string,
): Effect.Effect<{ tickets: ChefTicket[] }, NotFound | DbError> =>
  Effect.gen(function* () {
    yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const revisions = yield* listRevisionsEffect(deps.db, sessionId);
    return { tickets: yield* readTicketsSvc(deps, sessionId, revisions) };
  });

export type NewTicket = {
  number: number;
  title: string;
  description: string;
  criteria: readonly string[];
  blockedBy: readonly number[];
  decisions: readonly string[];
};

export const writeTicketsSvc = (
  deps: ChefDeps,
  { sessionId, tickets }: { sessionId: string; tickets: readonly NewTicket[] },
): Effect.Effect<{ written: number[]; kept: number[] }, NotFound | Conflict | Invalid | DbError> =>
  Effect.gen(function* () {
    const { understoodAt } = yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const decisions = yield* listDecisionsEffect(deps.db, sessionId);
    const [latest] = yield* listRevisionsEffect(deps.db, sessionId);
    if (!latest || !isUnderstood(understoodAt, decisions) || !isCurrent(latest, understoodAt)) {
      return yield* new Conflict({ message: "There is no Spec for the current shared understanding to split." });
    }
    const existing = new Map((yield* listTicketsEffect(deps.db, sessionId)).map((one) => [one.number, one]));
    const graph = new Map<number, readonly number[]>([...existing.values()].map((one) => [one.number, one.blockedBy]));
    const open = tickets.filter(({ number }) => (existing.get(number)?.status ?? "open") === "open");
    if (new Set(tickets.map(({ number }) => number)).size !== tickets.length) {
      return yield* new Invalid({ message: "Two Tickets have the same number" });
    }
    for (const { number, blockedBy } of open) graph.set(number, blockedBy);
    const unknown = open.flatMap(({ blockedBy }) => blockedBy).find((number) => !graph.has(number));
    if (unknown !== undefined) return yield* new Invalid({ message: `There is no Ticket ${unknown} to wait for` });
    const looped = loopedTicket(graph);
    if (looped !== undefined) return yield* new Invalid({ message: `Ticket ${looped} would wait for itself` });
    const decisionRows = new Map(decisions.map(({ id, rowId }) => [id, rowId]));
    const missing = open.flatMap((one) => one.decisions).find((id) => !decisionRows.has(id));
    if (missing) return yield* new Invalid({ message: `The Session has no Decision ${missing}` });

    const rowIds = new Map(open.map(({ number }) => [number, existing.get(number)?.rowId ?? crypto.randomUUID()]));
    const rowIdOf = (number: number) => rowIds.get(number) ?? existing.get(number)!.rowId;
    const drafts = open.map((one) => ({
      ...one,
      rowId: rowIdOf(one.number),
      isNew: !existing.has(one.number),
      blockedByIds: [...new Set(one.blockedBy)].map(rowIdOf),
      decisionIds: [...new Set(one.decisions)].map((id) => decisionRows.get(id)!),
    }));
    yield* saveTicketsEffect(deps.db, sessionId, latest.number, drafts);
    yield* tellSessionSvc(deps, sessionId);
    const written = open.map(({ number }) => number);
    return { written, kept: tickets.map(({ number }) => number).filter((number) => !written.includes(number)) };
  });

export const addTicketSvc = (
  deps: ChefDeps,
  sessionId: string,
  body: AddChefTicketBody,
): Effect.Effect<{ number: number }, NotFound | Conflict | Invalid | DbError> =>
  Effect.gen(function* () {
    yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const [latest] = yield* listRevisionsEffect(deps.db, sessionId);
    if (!latest)
      return yield* new Conflict({ message: "The Session has no Spec yet, so there is nothing to add a Ticket to." });
    const existing = yield* listTicketsEffect(deps.db, sessionId);
    const number = existing.reduce((highest, one) => Math.max(highest, one.number), 0) + 1;
    if (number > CHEF_TICKETS_MAX) {
      return yield* new Conflict({ message: `A Session holds at most ${CHEF_TICKETS_MAX} Tickets.` });
    }
    const rowIds = new Map(existing.map((one) => [one.number, one.rowId]));
    const graph = new Map<number, readonly number[]>(existing.map((one) => [one.number, one.blockedBy]));
    graph.set(number, body.blockedBy);
    const unknown = body.blockedBy.find((other) => !graph.has(other));
    if (unknown !== undefined) return yield* new Invalid({ message: `There is no Ticket ${unknown} to wait for` });
    const looped = loopedTicket(graph);
    if (looped !== undefined) return yield* new Invalid({ message: `Ticket ${looped} would wait for itself` });
    const decisions = new Map((yield* listDecisionsEffect(deps.db, sessionId)).map(({ id, rowId }) => [id, rowId]));
    const missing = body.decisions.find((id) => !decisions.has(id));
    if (missing) return yield* new Invalid({ message: `The Session has no Decision ${missing}` });

    yield* addTicketEffect(deps.db, sessionId, latest.number, {
      rowId: crypto.randomUUID(),
      number,
      title: body.title,
      description: body.description,
      criteria: body.criteria,
      blockedByIds: [...new Set(body.blockedBy)].map((other) => rowIds.get(other)!),
      decisionIds: [...new Set(body.decisions)].map((id) => decisions.get(id)!),
    });
    yield* tellSessionSvc(deps, sessionId);
    return { number };
  });

const findTicketSvc = (deps: ChefDeps, sessionId: string, number: number) =>
  Effect.gen(function* () {
    yield* findSessionEffect(deps.db, deps.ownerPartyId, sessionId);
    const tickets = yield* listTicketsEffect(deps.db, sessionId);
    const ticket = tickets.find((candidate) => candidate.number === number);
    if (!ticket) return yield* new NotFound({ message: `The Session has no Ticket ${number}` });
    return { ticket, tickets };
  });

export const startTicketSvc = (
  deps: ChefDeps,
  { sessionId, ticket: number, branch }: { sessionId: string; ticket: number; branch: string },
): Effect.Effect<{ status: ChefTicketStatusValue }, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    const { ticket, tickets } = yield* findTicketSvc(deps, sessionId, number);
    if (ticket.status === "done") return yield* new Conflict({ message: `Ticket ${number} is done` });
    const blocker = ticket.blockedBy.find((other) =>
      tickets.some((candidate) => candidate.number === other && candidate.status !== "done"),
    );
    if (blocker !== undefined) {
      return yield* new Conflict({ message: `Ticket ${number} waits for Ticket ${blocker}, which is not done` });
    }
    yield* startTicketEffect(deps.db, ticket.rowId, branch);
    yield* tellSessionSvc(deps, sessionId);
    return { status: "in_progress" as const };
  });

export type FinishRequest = {
  sessionId: string;
  ticket: number;
  status: "in_review" | "done";
  criteria: readonly { number: number; met: boolean }[];
  pullRequest?: string;
};

export const finishTicketSvc = (
  deps: ChefDeps,
  { sessionId, ticket: number, status, criteria, pullRequest }: FinishRequest,
): Effect.Effect<{ status: ChefTicketStatusValue }, NotFound | Conflict | Invalid | DbError> =>
  Effect.gen(function* () {
    const { ticket } = yield* findTicketSvc(deps, sessionId, number);
    if (ticket.status === "open") {
      return yield* new Conflict({ message: `Ticket ${number} is not started. Call start_ticket first.` });
    }
    const reported = new Set(criteria.map((criterion) => criterion.number));
    const eachOnce =
      criteria.length === ticket.criteria.length &&
      ticket.criteria.every((criterion) => reported.has(criterion.number));
    if (!eachOnce) {
      const count = ticket.criteria.length;
      return yield* new Invalid({ message: `Report each of the ${count} criteria of Ticket ${number} once` });
    }
    const unmet = criteria.some(({ met }) => !met);
    const next: ChefTicketStatusValue = status === "done" && unmet ? "in_progress" : status;
    const change = { status: next, pullRequest: pullRequest ?? ticket.pullRequest };
    yield* finishTicketEffect(deps.db, ticket.rowId, change, criteria);
    yield* tellSessionSvc(deps, sessionId);
    return { status: next };
  });
