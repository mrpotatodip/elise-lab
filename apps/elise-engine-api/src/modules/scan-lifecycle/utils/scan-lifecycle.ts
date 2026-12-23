import { and, gte, inArray, lt, ne, notInArray, type SQL } from "drizzle-orm";
import { scans } from "@repo/db-elise/schema";
import { SCANS_STALL_WINDOW_MS } from "#/constants";
import type { ScanState } from "#/schemas";

export const LIVE_SCAN_STATES: readonly ScanState[] = ["queued", "running"];

export const isLiveScanState = (state: ScanState): boolean => LIVE_SCAN_STATES.includes(state);

export const scanWritesAllowedOf = (state: ScanState): "all" | "spend" => (isLiveScanState(state) ? "all" : "spend");

export const liveScanStateSql = (): SQL => inArray(scans.status, [...LIVE_SCAN_STATES]);

export const endedScanStateSql = (): SQL => notInArray(scans.status, [...LIVE_SCAN_STATES]);

export const notDiffScanSql = (): SQL => ne(scans.kind, "diff");

export const lastLiveAtOf = (nowMs: number): Date => new Date(nowMs - SCANS_STALL_WINDOW_MS);

export const liveScansSql = (nowMs: number): SQL | undefined =>
  and(liveScanStateSql(), gte(scans.updatedAt, lastLiveAtOf(nowMs)));

export const stalledScansSql = (nowMs: number): SQL | undefined =>
  and(liveScanStateSql(), lt(scans.updatedAt, lastLiveAtOf(nowMs)));
