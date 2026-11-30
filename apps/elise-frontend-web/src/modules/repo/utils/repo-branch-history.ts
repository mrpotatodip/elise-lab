type HistoryScan = {
  branchId?: string | null;
  commitSha?: string | null;
  ref?: string | null;
};

export function repoBranchHistory<T extends HistoryScan>(
  history: readonly T[],
  branch: { id: string; name: string; isDefault: boolean },
): T[] {
  const commits = new Set(history.filter((scan) => scan.branchId === branch.id).map((scan) => scan.commitSha));
  return history.filter((scan) => {
    if (scan.branchId) return scan.branchId === branch.id;
    if (scan.commitSha) return commits.has(scan.commitSha) || (branch.isDefault && !scan.ref);
    return scan.ref ? scan.ref === branch.name : branch.isDefault;
  });
}
