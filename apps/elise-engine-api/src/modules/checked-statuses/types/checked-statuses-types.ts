export type CheckedScan = { scanId: string; commit: string; model: string; effort: string; r2Key: string };

export type EarlierScanStatuses = {
  scanId: string;
  commit: string;
  model: string;
  effort: string;
  entries: unknown[];
};
