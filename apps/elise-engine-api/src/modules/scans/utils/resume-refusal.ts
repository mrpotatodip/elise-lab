import { failureCodeOf, type ResumeSource } from "#/modules/scan-ledger";
import { isLiveScanState } from "#/modules/scan-lifecycle";
import { SCANS_RESUME_ALREADY_RESUMED_MESSAGE, SCAN_PROFILE } from "#/constants";
import {
  RESUME_PROFILE_REMOVED_MESSAGE,
  RESUME_ACTIVE_MESSAGE,
  RESUME_CLOUD_MESSAGE,
  RESUME_DIFF_MESSAGE,
  RESUME_POOL_SPENT_MESSAGE,
  RESUME_SUCCEEDED_MESSAGE,
  RESUME_ARCHIVE_MESSAGE,
} from "#/modules/scans/constants";

export type ResumeRefusal = { kind: "conflict" | "invalid"; message: string };

export const resumeRefusalOf = (source: ResumeSource): ResumeRefusal | null => {
  if (source.kind === "diff") return { kind: "invalid", message: RESUME_DIFF_MESSAGE };
  if (source.job === null) return { kind: "invalid", message: RESUME_CLOUD_MESSAGE };
  if (isLiveScanState(source.status)) return { kind: "conflict", message: RESUME_ACTIVE_MESSAGE };
  if (source.status === "succeeded") return { kind: "conflict", message: RESUME_SUCCEEDED_MESSAGE };
  if (source.profile !== SCAN_PROFILE) return { kind: "conflict", message: RESUME_PROFILE_REMOVED_MESSAGE };
  if (source.status === "failed" && failureCodeOf(source.error) === "budget_spent")
    return { kind: "conflict", message: RESUME_POOL_SPENT_MESSAGE };
  if (source.resumedByScanId !== null)
    return { kind: "conflict", message: `${SCANS_RESUME_ALREADY_RESUMED_MESSAGE}: ${source.resumedByScanId}` };
  if (source.archive !== null) return { kind: "invalid", message: RESUME_ARCHIVE_MESSAGE };
  return null;
};
