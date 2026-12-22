// -----
// Scan options
// -----
export { SCAN_CAP_USD, SCAN_EFFORTS, SCAN_MODELS, SCAN_PROFILES, SCAN_SKILLS } from "@repo/contracts/elise";

export const SCAN_PROFILE = "standard";
export const SCAN_EFFORT = "high";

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
export const FIX_CHECK_ANSWERS_FILE = "fix-check-answers.json";
export const STATUS_FACTS_FILE = "status-facts.json";
export const DIFF_SCAN_LINES_FILE = "changed-lines.json";
export const SCAN_KEPT_FILES = [
  ...SCAN_REPORT_FILES,
  DIFF_SCAN_LINES_FILE,
  "architecture.md",
  STATUS_FACTS_FILE,
  OPEN_PROBLEM_CHECKS_FILE,
  FIX_CHECK_ANSWERS_FILE,
] as const;

export const SCAN_SERVABLE_FILES = [...SCAN_REPORT_FILES, "recheck.json", "prior-findings.json"] as const;

export const SCANS_STALL_WINDOW_MS = 30 * 60 * 1000;

export const SCANS_SCAN_ID_PATTERN = /^[\w-]{1,100}$/;
export const SCANS_RESUME_ALREADY_RESUMED_MESSAGE = "This Scan was already resumed as another Scan";
