import type { FindingTriage, FindingTriageBody } from "../schemas";

export type BulkDecision = Pick<FindingTriageBody, "fingerprint" | "status" | "note" | "duplicateOf">;
export type SavedDecision = { fingerprint: string; triage: FindingTriage };

const AT_ONCE = 4;

export async function saveDecisions(
  decisions: readonly BulkDecision[],
  save: (decision: BulkDecision) => Promise<FindingTriage>,
) {
  const saved: SavedDecision[] = [];
  const failures: PromiseRejectedResult["reason"][] = [];
  const waiting = [...decisions];
  const work = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const { fingerprint } = next;
      try {
        saved.push({ fingerprint, triage: await save(next) });
      } catch (error) {
        failures.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return { saved, failures };
}
