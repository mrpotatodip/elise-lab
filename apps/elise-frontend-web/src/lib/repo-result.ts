import type { Repo } from "@repo/contracts/elise";

type RepoScanState = Pick<Repo, "defaultBranch" | "scans" | "lastScanStatus">;

export const repoHasResult = ({ defaultBranch, scans, lastScanStatus }: RepoScanState) =>
  defaultBranch !== null && (scans > 1 || (scans === 1 && lastScanStatus === "succeeded"));
