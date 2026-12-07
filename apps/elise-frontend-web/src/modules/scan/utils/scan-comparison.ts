import type { ScanStatus } from "../schemas";

export const hasScanComparison = (scan: Pick<ScanStatus, "status" | "branchId" | "fixCheckOf" | "summary">) =>
  scan.status === "succeeded" && Boolean(scan.branchId || scan.fixCheckOf) && Boolean(scan.summary);
