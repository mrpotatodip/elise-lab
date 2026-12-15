import type { CrossCheckVerdictValue } from "@repo/contracts/elise";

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
