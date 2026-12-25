import type { ScanStatus, Verdict } from "../schemas";

export type BranchFindingSet = { all: ReadonlySet<string>; open: ReadonlySet<string> };

type GapInput = {
  verdict: Pick<Verdict, "open" | "accepted" | "dismissed" | "scans">;
  branchId: string;
  branch: BranchFindingSet | null;
  scans: readonly Pick<ScanStatus, "scanId" | "branchId" | "fixCheckOf">[];
};

export function verdictBranchGap({ verdict, branchId, branch, scans }: GapInput) {
  if (!branch) return null;
  const onCommit = new Set([...verdict.open, ...verdict.accepted, ...verdict.dismissed].map((f) => f.fingerprint));
  const older = [...branch.open].filter((fingerprint) => !onCommit.has(fingerprint)).length;
  const missing = verdict.open.filter((f) => !branch.all.has(f.fingerprint)).length;
  if (missing === 0) return { older, oneOff: 0, oneOffScanIds: [] };

  const known = new Map(scans.map((scan) => [scan.scanId, scan]));
  const counted = verdict.scans.ids.map((id) => known.get(id));
  const complete = counted.every((scan) => scan !== undefined);
  const otherBranch = counted.some((scan) => scan?.branchId && scan.branchId !== branchId);
  const oneOffScanIds = counted.flatMap((scan) => (scan && !scan.branchId && !scan.fixCheckOf ? [scan.scanId] : []));
  const sure = complete && !otherBranch && oneOffScanIds.length > 0;
  return { older, oneOff: sure ? missing : null, oneOffScanIds: sure ? oneOffScanIds : [] };
}
