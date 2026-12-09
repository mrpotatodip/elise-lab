import type { ChefActionValue, ChefDecision } from "@repo/contracts/chef";

export const allSettled = (decisions: readonly ChefDecision[]) => decisions.every(({ state }) => state === "settled");

export const isUnderstood = (understoodAt: Date | null, decisions: readonly ChefDecision[]) =>
  understoodAt !== null && allSettled(decisions);

// Written since the user last confirmed shared understanding.
export const isCurrent = (revision: { writtenAt: string }, understoodAt: Date | null) =>
  understoodAt !== null && Date.parse(revision.writtenAt) >= understoodAt.getTime();

type SessionState = {
  asked: boolean;
  roundOpen: boolean;
  decisions: readonly ChefDecision[];
  understoodAt: Date | null;
  latest: { writtenAt: string; ticketsWritten: boolean } | undefined;
};

export const actionsFor = ({ asked, roundOpen, decisions, understoodAt, latest }: SessionState): ChefActionValue[] => {
  if (!asked || roundOpen) return [];
  if (!allSettled(decisions)) return ["keep_going"];
  if (!latest || !isCurrent(latest, understoodAt)) return ["make_spec", "keep_going"];
  return latest.ticketsWritten ? ["keep_going"] : ["make_tickets", "keep_going"];
};
