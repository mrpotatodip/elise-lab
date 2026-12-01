// -----
// Scan options
// -----
import type { SCAN_PROFILES } from "@repo/contracts/elise";

export { SCAN_EFFORTS, SCAN_MODELS, SCAN_PROFILES, SCAN_SKILLS } from "@repo/contracts/elise";

// -----
// The Budget cap of a full Scan for each profile, in dollars: the
// most it may spend, and what it gets when the request names no cap.
// A request may lower it, never raise it. PROVISIONAL: nobody has
// measured a full Scan yet, so these are guesses to change after the
// first real Scans (#142). MAX_BUDGET_FULL_USD guards the table: a
// profile whose cap is above it refuses its Scans before any hold.
// -----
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
// -----
// What a succeeded Scan keeps: the report files, the architecture map
// the next Scan of the Branch starts from, and the check Phase's answer
// for each open problem it was handed (spec #464). The last two are
// never served (SCAN_SERVABLE_FILES leaves them out), and the prompts
// that ask for the report files do not name them.
// -----
export const OPEN_PROBLEM_CHECKS_FILE = "open-problem-checks.json";
export const SCAN_KEPT_FILES = [...SCAN_REPORT_FILES, "architecture.md", OPEN_PROBLEM_CHECKS_FILE] as const;

// -----
// What an older Scan saved besides these: its answer to the Prior
// findings and the list it was given. No new Scan writes them, but
// an old Scan's page still serves them.
// -----
export const SCAN_SERVABLE_FILES = [...SCAN_REPORT_FILES, "recheck.json", "prior-findings.json"] as const;

// -----
// The stall window, the same for every Scan (ADR 0021): a queued or
// running Scan whose updated_at is older is a Stalled Scan. The
// Workflow's heartbeat refreshes updated_at while it polls, so the
// window only has to outlast the longest step that does not poll,
// with its retries (the limits test checks it).
// -----
export const SCANS_STALL_WINDOW_MS = 30 * 60 * 1000;

// -----
// A Scan ID in a path, and the refusal of a second resume of one
// Scan (ADR 0016). The routes and the ledger both use them.
// -----
export const SCANS_SCAN_ID_PATTERN = /^[\w-]{1,100}$/;
export const SCANS_RESUME_ALREADY_RESUMED_MESSAGE = "This Scan was already resumed as another Scan";
