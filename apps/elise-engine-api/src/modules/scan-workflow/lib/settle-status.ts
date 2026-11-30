import type { ScanStateValue } from "@repo/contracts/elise";

export const settleStatusOf = (
  rowStatus: ScanStateValue | null,
  workflowStatus: "succeeded" | "failed",
): "succeeded" | "failed" | null => {
  if (rowStatus === "stopped") return null;
  if (rowStatus === "succeeded" || rowStatus === "failed") return rowStatus;
  return workflowStatus;
};
