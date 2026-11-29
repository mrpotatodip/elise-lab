import type { ScanStatus } from "../schemas";

export const hasScanComparison = (scan: ScanStatus) =>
  scan.status === "succeeded" && Boolean(scan.branchId) && Boolean(scan.summary);
