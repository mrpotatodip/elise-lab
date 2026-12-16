import { SCANS_DISAGREE_TITLE } from "#/modules/scan";
import type { RepoFinding } from "../schemas";

export const repoMissedCopy = ({
  checkedNotFound,
  scansDisagree,
}: Pick<RepoFinding, "checkedNotFound" | "scansDisagree">) => {
  if (scansDisagree)
    return {
      row: SCANS_DISAGREE_TITLE,
      lead: "Scans of this commit disagree: the latest full scan checked and did not find it",
    };
  return {
    row: "Not in the latest full scan",
    lead: checkedNotFound
      ? "Checked, not found in the latest full scan"
      : "Not in the latest full scan, not re-checked",
  };
};
