import type { ScanStatus } from "../schemas";

type Start = Pick<ScanStatus, "startChannel" | "startedBy" | "runner">;

const FALLBACK = "a team member";
const CHANNEL_NAMES = { dashboard: "the dashboard", cli: "the CLI" } as const;

const starterName = (scan: Start) => scan.startedBy?.name ?? FALLBACK;

export function scanStarterInList(scan: Start): string | null {
  if (!scan.startChannel) return null;
  return scan.startChannel === "pull_request" ? "by a pull request" : `by ${starterName(scan)}`;
}

export function scanStarterInStatus(scan: Start): string | null {
  if (!scan.startChannel) return null;
  if (scan.startChannel !== "pull_request") return `by ${starterName(scan)}`;
  return `by a pull request, on ${scan.runner?.ownerName ?? FALLBACK}'s Runner`;
}

export function scanStarterFact(scan: Start): string | null {
  if (!scan.startChannel) return null;
  if (scan.startChannel === "pull_request") return "A pull request";
  return `${starterName(scan)}, from ${CHANNEL_NAMES[scan.startChannel]}`;
}
