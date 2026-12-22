import type { FindingSeverityValue, ScanStateValue } from "@repo/contracts/elise";
import { VERDICT_LIMITS } from "#/modules/verdict/constants";
import type { PullStatusVerdict } from "#/modules/source-app/types";

export type PullStatusInput = {
  status: ScanStateValue;
  partial: boolean | null;
  severities: readonly (FindingSeverityValue | null)[];
};

const countOf = (severities: PullStatusInput["severities"], wanted: FindingSeverityValue) =>
  severities.filter((severity) => severity === wanted).length;

export const pullStatusOf = ({ status, partial, severities }: PullStatusInput): PullStatusVerdict => {
  if (status === "queued" || status === "running")
    return { state: "pending", text: "Elise is scanning this pull request" };
  if (status === "failed")
    return { state: "failure", text: "The Elise Scan failed, so this pull request was not read" };
  if (status === "stopped")
    return { state: "failure", text: "The Elise Scan was stopped, so this pull request was not read" };
  if (partial !== false) return { state: "failure", text: "The Elise Scan ran only partly, so some code was not read" };
  const critical = countOf(severities, "critical");
  const high = countOf(severities, "high");
  const medium = countOf(severities, "medium");
  const over = [
    critical > VERDICT_LIMITS.critical ? `${critical} critical` : null,
    high > VERDICT_LIMITS.high ? `${high} high` : null,
    medium > VERDICT_LIMITS.medium ? `${medium} medium (at most ${VERDICT_LIMITS.medium})` : null,
  ].filter((part) => part !== null);
  if (over.length > 0) return { state: "failure", text: `Elise found ${over.join(", ")}` };
  return { state: "success", text: "Complete Elise Scan: nothing over the limits" };
};
