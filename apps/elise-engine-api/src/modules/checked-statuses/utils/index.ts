import { HANDOVER_FILE_MAX, type HandoverFile } from "@repo/contracts/elise";
import { z } from "zod";
import { CHECKED_STATUSES_FILE } from "#/modules/checked-statuses/constants";

const EntriesSchema = z.array(z.unknown());

export type EarlierScanStatuses = {
  scanId: string;
  commit: string;
  model: string;
  effort: string;
  entries: unknown[];
};

export const entriesOfFile = (text: string | null): unknown[] => {
  if (text === null) return [];
  try {
    return EntriesSchema.safeParse(JSON.parse(text)).data ?? [];
  } catch {
    return [];
  }
};

const fileOf = (scans: readonly EarlierScanStatuses[]) => JSON.stringify({ scans });

export const checkedStatusesHandover = (scans: readonly EarlierScanStatuses[]): HandoverFile[] => {
  const kept = scans.filter((scan) => scan.entries.length > 0).map((scan) => ({ ...scan, entries: [...scan.entries] }));
  while (kept.length > 0 && fileOf(kept).length > HANDOVER_FILE_MAX) {
    const last = kept[kept.length - 1];
    last.entries.pop();
    if (last.entries.length === 0) kept.pop();
  }
  return kept.length === 0 ? [] : [{ name: CHECKED_STATUSES_FILE, content: fileOf(kept) }];
};
