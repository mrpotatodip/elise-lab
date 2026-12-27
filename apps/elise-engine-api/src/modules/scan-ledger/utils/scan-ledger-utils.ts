import { z } from "zod";
import type { scans } from "@repo/db-elise/schema";
import {
  SCAN_MODEL_UNREPORTED,
  ScanPhaseUsageSchema,
  type FindingOriginValue,
  type FindingSeverityValue,
  type FindingStatusValue,
  type ScanArchiveRef,
  type ScanArtifact,
  type ScanRunner,
  type ScanSummary,
} from "@repo/contracts/elise";
import { ScanStatusSchema, type ScanParams, type ScanStatus } from "#/schemas";
import { failureCodeOf } from "./failure-code";

type ScanRow = typeof scans.$inferSelect;

const phasesOf = (stored: ScanRow["phaseUsage"]) => {
  const parsed = z.array(ScanPhaseUsageSchema).safeParse(stored);
  return parsed.success ? parsed.data : null;
};

export const personNameOf = (firstName: string | null, lastName: string | null): string | null =>
  `${firstName ?? ""} ${lastName ?? ""}`.trim() || null;

export const recordedModelOf = ({ options, runnerId }: Pick<ScanParams, "options" | "runnerId">) =>
  options.ownModel === true && runnerId !== undefined ? SCAN_MODEL_UNREPORTED : options.model;

const JobOptionsTextSchema = z
  .string()
  .transform((text, ctx) => {
    try {
      return JSON.parse(text);
    } catch {
      ctx.addIssue({ code: "custom", message: "the job's options are not JSON" });
      return z.NEVER;
    }
  })
  .pipe(z.object({ scopePaths: z.array(z.string()).optional() }));

const scopePathsOf = (optionsJson: string | undefined): string[] | undefined => {
  if (optionsJson === undefined) return undefined;
  const { scopePaths } = JobOptionsTextSchema.parse(optionsJson);
  return scopePaths?.length ? scopePaths : undefined;
};

export const scanRowToStatus = (
  row: ScanRow,
  artifacts: ScanArtifact[],
  summary: ScanSummary | null = null,
  runner: ScanRunner | null = null,
  archive: ScanArchiveRef | null = null,
  optionsJson?: string,
  resumedByScanId: string | null = null,
  starterName: string | null = null,
): ScanStatus =>
  ScanStatusSchema.parse({
    startChannel: row.startChannel,
    startedBy: row.startChannel === "dashboard" || row.startChannel === "cli" ? { name: starterName } : null,
    resumesScanId: row.resumesScanId,
    resumedByScanId,
    fixCheckOf: row.fixCheckOf,
    verifyOnly: row.verifyOnly,
    kind: row.kind,
    partial: row.partial,
    scanId: row.id,
    accountId: row.tenantId,
    repo: row.repo,
    repoId: row.repoId,
    isPrivate: row.isPrivate,
    commitSha: row.commitSha,
    ref: row.ref,
    branch: row.branch,
    branchId: row.branchId,
    untrackedReason: row.untrackedReason,
    profileMet: row.profileMet,
    signalPairsSkipped: row.signalPairsSkipped,
    skill: row.skill,
    model: row.model,
    effort: row.effort,
    profile: row.profile,
    maxBudgetUsd: Number(row.maxBudgetUsd),
    scopePaths: scopePathsOf(optionsJson),
    status: row.status,
    step: row.step,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    error: row.error,
    failureCode: row.status === "failed" ? failureCodeOf(row.error) : null,
    files: artifacts.length > 0 ? artifacts.map((artifact) => artifact.name) : null,
    artifacts,
    summary,
    runner,
    archive,
    usage:
      row.costUsd === null
        ? null
        : {
            inputTokens: row.inputTokens ?? 0,
            outputTokens: row.outputTokens ?? 0,
            cacheReadTokens: row.cacheReadTokens ?? 0,
            cacheWriteTokens: row.cacheWriteTokens ?? 0,
            costUsd: Number(row.costUsd),
            phases: phasesOf(row.phaseUsage),
            turns: row.turns,
            durationMs: row.durationMs,
          },
  });

type FindingCount = {
  status: FindingStatusValue;
  severity: FindingSeverityValue | null;
  origin: FindingOriginValue;
  total: number;
};

export const summaryOf = (row: ScanRow, counts: FindingCount[]): ScanSummary | null => {
  if (row.verifyOnly) return null;
  const recorded = row.skill === "lite" || (row.skill === "full" && row.partial !== null);
  if (row.status !== "running" && (row.status !== "succeeded" || !recorded)) return null;
  const recheck =
    row.priorsGiven === null
      ? null
      : {
          given: row.priorsGiven,
          carried: row.priorsCarried ?? 0,
          closed: row.priorsClosed ?? 0,
          unchecked: row.priorsUnchecked ?? 0,
        };
  const summary: ScanSummary = {
    total: 0,
    severity: { critical: 0, high: 0, medium: 0, low: 0, informational: 0 },
    needsValidation: 0,
    new: 0,
    carried: 0,
    recheck,
  };
  for (const { status, severity, origin, total } of counts) {
    summary.total += total;
    summary[origin] += total;
    if (status === "needs_validation" || severity === null) summary.needsValidation += total;
    else summary.severity[severity] += total;
  }
  return summary;
};
