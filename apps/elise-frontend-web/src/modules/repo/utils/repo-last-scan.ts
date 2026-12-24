import type { Repo } from "../schemas";

type LastScanRepo = Pick<Repo, "defaultBranch" | "branchNames" | "lastScanStatus" | "lastScanAt" | "defaultBranchScan">;

export function repoLastScan(repo: LastScanRepo) {
  if (repo.defaultBranchScan)
    return { status: repo.defaultBranchScan.status, at: repo.defaultBranchScan.createdAt, anyBranch: false };
  return { status: repo.lastScanStatus, at: repo.lastScanAt, anyBranch: repo.branchNames.length > 1 };
}
