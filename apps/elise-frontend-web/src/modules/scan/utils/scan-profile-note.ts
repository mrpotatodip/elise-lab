import type { ProfileMetValue } from "@repo/contracts/elise";
import { SCAN_PROFILE_NAMES } from "../constants";
import type { ScanStatus } from "../schemas";
import type { ScanProfileNote } from "../types";

const RANK = { quick: 1, standard: 2, deep: 3 } as const;

const nameOf = (profile: ScanStatus["profile"]) =>
  SCAN_PROFILE_NAMES.find((option) => option.value === profile)?.label ?? profile;

export function scanPartialNote(scan: Pick<ScanStatus, "partial" | "verifyOnly">) {
  if (scan.partial !== true) return null;
  if (scan.verifyOnly) {
    return {
      badge: "Partial scan",
      title: "This fix check is partial.",
      detail:
        "It did not reach every problem. Those it did not reach read Can't tell. REPORT.md says what stopped. Run the fix check again to check them.",
    };
  }
  return {
    badge: "Partial scan",
    title: "This scan is partial.",
    detail:
      "It did not finish all of its work, so it is not a full scan in the Verdict. The findings are kept. REPORT.md says what stopped. Run the scan again for a full pass.",
  };
}

export function scanNothingReportedText(met: ProfileMetValue | null | undefined) {
  if (met === "none") return "Nothing was reported, but the search was not complete. This is not a clean result.";
  return "Nothing was reported. That does not prove the code is safe.";
}

export function scanProfileNote(
  asked: ScanStatus["profile"],
  met: ProfileMetValue | null | undefined,
): ScanProfileNote | null {
  if (met === null || met === undefined) return null;
  const askedName = nameOf(asked);

  if (met === "none") {
    return {
      kind: "unmet",
      badge: "Did not run as asked",
      title: `Asked for ${askedName}. Its work did not run.`,
      detail:
        "The search was not complete: this Scan did not do the standard work, or left part of the code unreviewed. The findings are kept, but they do not come from a full review, and no findings does not mean clean. Run the Scan again.",
    };
  }

  if (RANK[met] >= RANK[asked]) return null;

  const metName = nameOf(met);
  return {
    kind: "lesser",
    badge: `Ran as ${metName}`,
    title: `Asked for ${askedName}. Ran as ${metName}${met === "quick" ? ", a single pass" : ""}.`,
    detail: `The extra work that ${askedName} needs did not run. The findings are kept. Run the Scan again for the full work.`,
  };
}
