import type { ChefSpecRevision, ChefTicket } from "@repo/contracts/chef";
import type { StoredTicket } from "../ticket-queries";

const answerIn = (revision: ChefSpecRevision | undefined, decisionId: string) => {
  const answer = revision?.decisions.find(({ id }) => id === decisionId)?.answer;
  return answer ? JSON.stringify([answer.text, answer.note ?? ""]) : null;
};

// revisions: newest first.
export const toChefTickets = (
  tickets: readonly StoredTicket[],
  revisions: readonly ChefSpecRevision[],
): ChefTicket[] => {
  const done = new Set(tickets.filter(({ status }) => status === "done").map(({ number }) => number));
  const latest = revisions[0];
  return tickets.map(({ rowId: _rowId, revision, ...ticket }) => {
    const written = revisions.find(({ number }) => number === revision);
    return {
      ...ticket,
      ready: ticket.status === "open" && ticket.blockedBy.every((number) => done.has(number)),
      affected:
        ticket.status !== "open" && ticket.decisions.some((id) => answerIn(written, id) !== answerIn(latest, id)),
    };
  });
};

// A Ticket that ends up waiting for itself, if any.
export const loopedTicket = (blockedBy: ReadonlyMap<number, readonly number[]>): number | undefined => {
  const clear = new Set<number>();
  const reaches = (number: number, path: ReadonlySet<number>): number | undefined => {
    if (path.has(number)) return number;
    if (clear.has(number)) return undefined;
    const next = new Set(path).add(number);
    for (const other of blockedBy.get(number) ?? []) {
      const looped = reaches(other, next);
      if (looped !== undefined) return looped;
    }
    clear.add(number);
    return undefined;
  };
  for (const number of blockedBy.keys()) {
    const looped = reaches(number, new Set());
    if (looped !== undefined) return looped;
  }
  return undefined;
};
