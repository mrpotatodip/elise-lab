import type { AttackPathStep, FindingIdentity } from "@repo/contracts/elise";
import { sha256Hex } from "@repo/db-elise";
import type { ScanParams } from "#/schemas";
import { SCAN_RECORDS_FULL_CLASS } from "#/modules/scan-records/constants";
import type { FullFinding } from "#/modules/scan-records/schemas";
import type { IdentifiedFindingRow } from "#/modules/scan-records/types";

const validationPlanText = (
  plan: { local?: string; deployment?: string },
  blocker?: string,
  blockers?: string[],
): string | null => {
  const missing = (blockers ?? []).filter((entry) => entry.length > 0).join("; ");
  const parts = [
    blocker ? `Blocked by: ${blocker}` : null,
    missing ? `Missing: ${missing}` : null,
    plan.local ? `Local: ${plan.local}` : null,
    plan.deployment ? `Deployment: ${plan.deployment}` : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join("\n");
};

const attackPathJsonOf = (finding: FullFinding): string | null => {
  const fixAt = finding.verdict === "confirmed" ? finding.fix_at : undefined;
  const steps = (finding.trace ?? []).map((step, index) => {
    if (!(step.kind && step.label && step.file && step.line !== undefined)) return null;
    const pathStep: AttackPathStep = { kind: step.kind, label: step.label, file: step.file, line: step.line };
    if (index === fixAt) pathStep.fix = true;
    return pathStep;
  });
  const everyStepIsComplete = steps.length > 0 && steps.every((step) => step !== null);
  return everyStepIsComplete ? JSON.stringify(steps) : null;
};

const identityKeyOf = (identity: FindingIdentity | undefined) =>
  identity === undefined
    ? undefined
    : JSON.stringify([
        identity.class,
        identity.file,
        identity.function ?? null,
        identity.function ? null : identity.quote,
      ]);

const codeTextOf = (identity: FindingIdentity | undefined) => {
  const text = identity?.quote?.split(/\s+/).filter(Boolean).join(" ");
  return text ? text : undefined;
};

export const fullFindingRowOf = async (
  finding: FullFinding,
  params: Pick<ScanParams, "accountId" | "scanId">,
): Promise<IdentifiedFindingRow> => {
  const first = finding.evidence[0];
  const confirmed = finding.verdict === "confirmed";
  return {
    identityKey: identityKeyOf(finding.identity),
    codeText: codeTextOf(finding.identity),
    tenantId: params.accountId,
    scanId: params.scanId,
    findingId: finding.fingerprint,
    fingerprint: await sha256Hex(finding.fingerprint),
    status: finding.verdict,
    severity: confirmed ? finding.severity.overall_severity : null,
    title: finding.title,
    class: finding.identity?.class ?? SCAN_RECORDS_FULL_CLASS,
    file: first?.file ?? null,
    line: first?.line ?? null,
    evidenceFiles: finding.evidence.map((entry) => entry.file),
    actor: finding.plain?.who ?? null,
    plainJson: finding.plain ? JSON.stringify(finding.plain) : null,
    attackPathJson: attackPathJsonOf(finding),
    impact: finding.description,
    evidence: finding.evidence.length === 0 ? null : finding.evidence.map((entry) => entry.description).join("\n"),
    fix: confirmed ? finding.remediation.strategy : (finding.suggested_fix ?? null),
    needsLogin: finding.needs_login ?? null,
    estimatedSeverity: confirmed ? null : (finding.estimated_severity ?? null),
    missingRepoJson: !confirmed && finding.missing_repo ? JSON.stringify(finding.missing_repo) : null,
    needs: confirmed ? null : validationPlanText(finding.validation_plan, finding.blocker, finding.blockers),
    statusReusedFrom: finding.status_reused_from ?? null,
    origin: "new",
  };
};
