import type { CrossCheckVerdictValue } from "@repo/contracts/elise";

export const SCAN_CROSS_CHECK_LABELS = {
  heading: "Cross-check",
  read: "Read",
  hintOnly: ". A hint only: it does not change this finding's status.",
} as const;

export const SCAN_CROSS_CHECK_OUT_OF_DATE = {
  newer_scan: "Out of date: a newer scan exists on one of these branches",
  not_judged_again: "Out of date: a later cross-check did not judge this finding again",
  unknown: "Out of date",
} as const;

export const SCAN_CROSS_CHECK_COPY = {
  confirmed: {
    label: "Missing in another repository",
    tone: "destructive",
    explain: "The other repository does not enforce the control this finding depends on.",
  },
  mitigated: {
    label: "Covered by another repository",
    tone: "success",
    explain:
      "Another repository seems to enforce the control. Open the cited line and check it before you record a decision.",
  },
  unverified: {
    label: "Could not be settled",
    tone: "neutral",
    explain: "The check could not show that the other repository covers this finding or misses it.",
  },
} as const satisfies Record<
  CrossCheckVerdictValue,
  { label: string; tone: "destructive" | "success" | "neutral"; explain: string }
>;
