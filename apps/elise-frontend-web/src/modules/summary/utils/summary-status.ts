import { repoHasResult } from "#/lib/repo-result";
import type { Repo, RepoFinding } from "#/modules/repo";
import { SUMMARY_COPY } from "../constants";

export type RepoStatus = "clear" | "attention" | "no_branch" | "not_scanned";

// -----
// A repository with no default branch is either never scanned, or scanned
// without a branch being tracked (a scan of a pasted commit, say). The
// two are not the same thing, and the second says so. A tracked branch
// is "clear" only once a scan of it has finished.
// -----
type ScannedRepo = Pick<Repo, "defaultBranch" | "open" | "scans" | "lastScanStatus" | "defaultBranchScan">;

export const repoStatus = (repo: ScannedRepo): RepoStatus => {
  if (repo.defaultBranch === null) return repo.scans > 0 ? "no_branch" : "not_scanned";
  if (repo.open.total > 0) return "attention";
  return repoHasResult(repo) ? "clear" : "not_scanned";
};

export const isListed = (repo: ScannedRepo) => ["clear", "attention"].includes(repoStatus(repo));

export const REPO_STATUS_BADGE = {
  clear: { label: "Clear", variant: "success" },
  attention: { label: "Needs attention", variant: "warning" },
  no_branch: { label: "No branch tracked", variant: "neutral" },
  not_scanned: { label: "Not scanned yet", variant: "neutral" },
} as const satisfies Record<RepoStatus, { label: string; variant: "success" | "warning" | "neutral" }>;

// -----
// "Clear" rests on earlier scans. When the newest one failed it found
// nothing because it did not finish, so the badge does not say green.
// -----
export const repoBadge = (repo: ScannedRepo) => {
  const status = repoStatus(repo);
  if (status === "clear" && (repo.defaultBranchScan?.status ?? repo.lastScanStatus) === "failed")
    return { label: "Nothing open, last scan failed", variant: "warning" } as const;
  return REPO_STATUS_BADGE[status];
};

export const findingStateLabel = (finding: Pick<RepoFinding, "state" | "status">): string => {
  if (finding.state === "regressed") return "Came back";
  return finding.status === "needs_validation" ? "Needs a person to check" : "Confirmed";
};

export const openFindings = <F extends Pick<RepoFinding, "state">>(findings: readonly F[]): F[] =>
  findings.filter((finding) => finding.state !== "fixed_by_code");

// -----
// Findings the agent could not confirm have no severity, so the dots
// leave them out; this says how many there are.
// -----
export const needsPersonLabel = (count: number): string => `${count} ${count === 1 ? "needs" : "need"} a person`;

export const findingAnchor = (findingId: string): string => `finding-${findingId}`;

export const findingPath = (repoId: string, findingId: string): string =>
  `/summary/${repoId}#${findingAnchor(findingId)}`;

// -----
// The line under a repository's name: its branch, or why there is
// nothing to list. The time of the last scan is shown beside it in the
// reader's own zone, so it is not written here too.
// -----
export const repoSubtitle = (repo: Pick<Repo, "defaultBranch" | "scans">): string => {
  if (repo.defaultBranch === null) return repo.scans > 0 ? SUMMARY_COPY.noBranch : SUMMARY_COPY.notScanned;
  return `Branch ${repo.defaultBranch}.`;
};

// -----
// One sentence on where the workspace stands, for a reader who will not
// add up the rows: how many of the scanned repositories have something
// open. A repository with no finished scan has nothing to count.
// -----
export const summaryStanding = (repos: readonly ScannedRepo[]): string => {
  const scanned = repos.filter(isListed);
  if (scanned.length === 0) return "No tracked branch has a finished scan yet, so nothing is listed.";
  const open = scanned.filter((repo) => repoStatus(repo) === "attention").length;
  const noun = scanned.length === 1 ? "repository" : "repositories";
  if (open === 0) return `Nothing is open in the ${scanned.length} scanned ${noun}.`;
  return `${open} of ${scanned.length} scanned ${noun} ${open === 1 ? "has" : "have"} something still open. The most urgent is first.`;
};

export const findingWhere = (finding: Pick<RepoFinding, "file" | "line">): string | null => {
  if (!finding.file) return null;
  return finding.line === null ? finding.file : `${finding.file}:${finding.line}`;
};
