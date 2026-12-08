import type {
  FindingTriageStatusValue,
  RepoFinding,
  RepoFindingStateValue,
  RepoOpen,
  SeverityCounts,
} from "@repo/contracts/elise";

export const branchStateOf = ({
  history,
}: {
  history: { state: RepoFindingStateValue } | null;
}): RepoFindingStateValue => history?.state ?? "open";

export type OpenCountRow = Pick<RepoFinding, "state" | "unchecked" | "severity"> & {
  triage: { status: FindingTriageStatusValue } | null;
};

const RESOLVED_BY_PERSON: ReadonlySet<FindingTriageStatusValue> = new Set([
  "fixed",
  "false_positive",
  "accepted_risk",
  "duplicate",
]);

export const isUnresolved = (finding: OpenCountRow): boolean =>
  (finding.state === "open" || finding.state === "regressed") &&
  !(finding.triage && RESOLVED_BY_PERSON.has(finding.triage.status));

export const latestScanOf = ({ unchecked, checkedNotFound }: { unchecked: boolean; checkedNotFound: boolean }) => {
  if (!unchecked) return "seen";
  return checkedNotFound ? "checked_not_found" : "not_rechecked";
};

const emptySeverity = (): SeverityCounts => ({ critical: 0, high: 0, medium: 0, low: 0, informational: 0 });

export const openCountsOf = (findings: OpenCountRow[]): RepoOpen => {
  const open: RepoOpen = { total: 0, severity: emptySeverity(), needsValidation: 0, regressed: 0, unchecked: 0 };
  for (const finding of findings.filter(isUnresolved)) {
    open.total += 1;
    if (finding.state === "regressed") open.regressed += 1;
    if (finding.unchecked) open.unchecked += 1;
    if (finding.severity === null) open.needsValidation += 1;
    else open.severity[finding.severity] += 1;
  }
  return open;
};

const SEVERITY_ORDER = ["critical", "high", "medium", "low", "informational"] as const;

export const severityRank = (severity: RepoFinding["severity"]): number =>
  severity === null ? SEVERITY_ORDER.length : SEVERITY_ORDER.indexOf(severity);
