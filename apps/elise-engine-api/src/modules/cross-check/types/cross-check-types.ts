import type {
  CrossCheckCommit,
  CrossCheckJobFinding,
  CrossCheckVerdictValue,
  RunnerJobStateValue,
} from "@repo/contracts/elise";
import type { TScanCrossCheckVerdict } from "@repo/db-elise/schema";

export type ClaimedCrossCheckJob = { id: string; payloadJson: string };

export type LastCrossCheckRun = {
  projectId: string;
  state: RunnerJobStateValue;
  reason: string | null;
  at: Date | string;
};

export type OpenFindingsOfRepo = { findings: CrossCheckJobFinding[]; truncated: boolean };

export type FindingOwner = { id: string; repoId: string };

export type NewerScan = { repoId: string; branch: string | null; commitSha: string | null; createdAt: Date };

export type StoredVerdict = TScanCrossCheckVerdict;

export type ProjectStart = {
  name: string;
  repos: { id: string; url: string; provider: string; role: string | null }[];
};

export type SealedVerdictRow = {
  repoId: string;
  fingerprint: string;
  verdict: CrossCheckVerdictValue;
  citationsJson: string;
  note: string | null;
  commits: CrossCheckCommit[];
};
