import type { RunnerJobSourceValue, SourceProviderValue } from "@repo/contracts/elise";

export type SourceProviderCapabilities = {
  canListRepos: boolean;
  hasBranches: boolean;
  isArchive: boolean;
  cloudScans: boolean;
};

export type SourceProvider = {
  id: SourceProviderValue;
  capabilities: SourceProviderCapabilities;
  addressPattern: RegExp;
  addressMessage: string;
  fixedBranch: string | null;
  runnerSource?: RunnerJobSourceValue;
  host: (address: string) => string | null;
  canonical: (address: string) => string;
  display: (address: string) => string;
};
