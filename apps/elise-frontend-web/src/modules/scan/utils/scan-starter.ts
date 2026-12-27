import {
  SCAN_START_CHANNEL_NAMES,
  SCAN_STARTED_BY_PULL_REQUEST,
  SCAN_STARTED_BY_PULL_REQUEST_FACT,
  SCAN_STARTER_FALLBACK,
} from "../constants";
import type { ScanStatus } from "../schemas";

type Start = Pick<ScanStatus, "startChannel" | "startedBy" | "runner">;

const starterName = (scan: Start) => scan.startedBy?.name ?? SCAN_STARTER_FALLBACK;

export function scanStarterInList(scan: Start): string | null {
  if (!scan.startChannel) return null;
  return scan.startChannel === "pull_request" ? SCAN_STARTED_BY_PULL_REQUEST : `by ${starterName(scan)}`;
}

export function scanStarterInStatus(scan: Start): string | null {
  if (!scan.startChannel) return null;
  if (scan.startChannel !== "pull_request") return `by ${starterName(scan)}`;
  return `${SCAN_STARTED_BY_PULL_REQUEST}, on ${scan.runner?.ownerName ?? SCAN_STARTER_FALLBACK}'s Runner`;
}

export function scanStarterFact(scan: Start): string | null {
  if (!scan.startChannel) return null;
  if (scan.startChannel === "pull_request") return SCAN_STARTED_BY_PULL_REQUEST_FACT;
  return `${starterName(scan)}, from ${SCAN_START_CHANNEL_NAMES[scan.startChannel]}`;
}
