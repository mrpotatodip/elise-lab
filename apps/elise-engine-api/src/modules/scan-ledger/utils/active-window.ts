import { and, gte, inArray, lt, type SQL } from "drizzle-orm";
import { scans } from "@repo/db-elise/schema";
import { SCANS_STALL_WINDOW_MS } from "#/constants";

export const lastLiveAtOf = (nowMs: number): Date => new Date(nowMs - SCANS_STALL_WINDOW_MS);

// -----
// SQL for a Scan that is queued or running and not stalled.
// -----
export const liveScansSql = (nowMs: number): SQL | undefined =>
  and(inArray(scans.status, ["queued", "running"]), gte(scans.updatedAt, lastLiveAtOf(nowMs)));

// -----
// SQL for a Scan that is queued or running and stalled.
// -----
export const stalledScansSql = (nowMs: number): SQL | undefined =>
  and(inArray(scans.status, ["queued", "running"]), lt(scans.updatedAt, lastLiveAtOf(nowMs)));
