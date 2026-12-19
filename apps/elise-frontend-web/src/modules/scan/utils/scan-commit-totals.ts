import type { CommitTotals } from "@repo/contracts/elise";

export const scanUnfinishedNote = (unfinished: number) => {
  if (unfinished === 0) return null;
  return unfinished === 1 ? "1 did not finish its coverage." : `${unfinished} did not finish their coverage.`;
};

export const scanReportedLabel = (totals: CommitTotals, fingerprint: string) => {
  const reported = totals.reportedBy[fingerprint];
  if (!reported) return null;
  const label = `Reported by ${reported} of ${totals.scans} Scans`;
  const note = scanUnfinishedNote(totals.unfinished);
  return note ? `${label}. ${note}` : label;
};
