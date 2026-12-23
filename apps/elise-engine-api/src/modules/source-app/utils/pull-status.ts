import type { FindingSeverityValue } from "@repo/contracts/elise";
import { VERDICT_LIMITS } from "#/modules/verdict/constants";
import { SOURCE_BELOW_BLOCKING_SEVERITIES } from "#/modules/source-app/constants";
import type { PullStatusInput, PullStatusVerdict, ScannedFinding } from "#/modules/source-app/types";

const countOf = (introduced: readonly ScannedFinding[], wanted: FindingSeverityValue) =>
  introduced.filter((finding) => finding.status === "confirmed" && finding.severity === wanted).length;

export const isUnprovenAboveLow = (finding: ScannedFinding): boolean =>
  finding.status === "needs_validation" && !SOURCE_BELOW_BLOCKING_SEVERITIES.includes(finding.estimatedSeverity);

export const pullStatusOf = ({ status, partial, introduced }: PullStatusInput): PullStatusVerdict => {
  if (status === "queued" || status === "running")
    return { state: "pending", text: "Elise is scanning this pull request" };
  if (status === "failed")
    return { state: "failure", text: "The Elise Scan failed, so this pull request was not read" };
  if (status === "stopped")
    return { state: "failure", text: "The Elise Scan was stopped, so this pull request was not read" };
  if (partial !== false) return { state: "failure", text: "The Elise Scan ran only partly, so some code was not read" };
  if (introduced === null)
    return { state: "failure", text: "Elise could not tell which lines this pull request changed" };
  const critical = countOf(introduced, "critical");
  const high = countOf(introduced, "high");
  const medium = countOf(introduced, "medium");
  const unproven = introduced.filter(isUnprovenAboveLow).length;
  const over = [
    critical > VERDICT_LIMITS.critical ? `${critical} critical` : null,
    high > VERDICT_LIMITS.high ? `${high} high` : null,
    medium > VERDICT_LIMITS.medium ? `${medium} medium (at most ${VERDICT_LIMITS.medium})` : null,
    unproven > 0 ? `${unproven} unproven above low, waiting for a decision` : null,
  ].filter((part) => part !== null);
  if (over.length > 0) return { state: "failure", text: `Introduced by this pull request: ${over.join(", ")}` };
  return { state: "success", text: "Complete Elise Scan: nothing introduced over the limits" };
};
