export const INLINE_LINK_CLASS =
  "inline-flex min-h-6 items-center gap-1 rounded-sm text-xs font-medium text-primary-ink underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export const REPORT_FILE = "REPORT.md";

// -----
// The four answers a commit can get, worded once for the verdict card and the sign-in panel.
// -----
export const VERDICT_TITLES = {
  pass: "Clear to ship",
  fail: "Blocked",
  needsReview: "Needs review",
  cannotTell: "Needs more scans",
} as const;
