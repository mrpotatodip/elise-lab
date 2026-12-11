import { sha256Hex } from "@repo/db-elise";
import type { ScanParams } from "#/schemas";
import { SCAN_RECORDS_FULL_CLASS } from "#/modules/scan-records/constants";
import type { FullFinding } from "#/modules/scan-records/schemas";
import type { ReportedFindingRow } from "#/modules/scan-records/types";

const validationPlanText = (plan: { local?: string; deployment?: string }): string | null => {
  const parts = [
    plan.local ? `Local: ${plan.local}` : null,
    plan.deployment ? `Deployment: ${plan.deployment}` : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join("\n");
};

export const fullFindingRowOf = async (
  finding: FullFinding,
  params: Pick<ScanParams, "accountId" | "scanId">,
): Promise<ReportedFindingRow> => {
  const first = finding.evidence[0];
  const confirmed = finding.verdict === "confirmed";
  return {
    tenantId: params.accountId,
    scanId: params.scanId,
    findingId: finding.fingerprint,
    fingerprint: await sha256Hex(finding.fingerprint),
    status: finding.verdict,
    severity: confirmed ? finding.severity.overall_severity : null,
    title: finding.title,
    class: SCAN_RECORDS_FULL_CLASS,
    file: first?.file ?? null,
    line: first?.line ?? null,
    evidenceFiles: finding.evidence.map((entry) => entry.file),
    actor: finding.plain?.who ?? null,
    plainJson: finding.plain ? JSON.stringify(finding.plain) : null,
    impact: finding.description,
    evidence: finding.evidence.length === 0 ? null : finding.evidence.map((entry) => entry.description).join("\n"),
    fix: confirmed ? finding.remediation.strategy : null,
    needs: confirmed ? null : validationPlanText(finding.validation_plan),
    origin: "new",
  };
};
