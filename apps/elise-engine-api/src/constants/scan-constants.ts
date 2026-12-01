// -----
// Scan options
// -----
import type { SCAN_PROFILES } from "@repo/contracts/elise";

export { SCAN_EFFORTS, SCAN_MODELS, SCAN_PROFILES, SCAN_SKILLS } from "@repo/contracts/elise";

export const SCAN_PROFILE_CAPS_USD = { quick: 12, standard: 24, deep: 50 } as const satisfies Record<
  (typeof SCAN_PROFILES)[number],
  number
>;

// -----
// Saved files
// -----
export const SCAN_REPORT_FILES = [
  "REPORT.md",
  "findings.json",
  "FINDINGS-DETAIL.md",
  "NEEDS-VALIDATION.md",
  "coverage-ledger.json",
  "run-metadata.json",
] as const;
export const OPEN_PROBLEM_CHECKS_FILE = "open-problem-checks.json";
export const SCAN_KEPT_FILES = [...SCAN_REPORT_FILES, "architecture.md", OPEN_PROBLEM_CHECKS_FILE] as const;

export const SCAN_SERVABLE_FILES = [...SCAN_REPORT_FILES, "recheck.json", "prior-findings.json"] as const;

export const SCANS_STALL_WINDOW_MS = 30 * 60 * 1000;

export const SCANS_SCAN_ID_PATTERN = /^[\w-]{1,100}$/;
export const SCANS_RESUME_ALREADY_RESUMED_MESSAGE = "This Scan was already resumed as another Scan";
