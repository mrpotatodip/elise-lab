import type { CrossCheckCommit, CrossCheckVerdictValue } from "@repo/contracts/elise";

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
