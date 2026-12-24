import type { SourceProviderValue } from "../schemas";

type ScannedCode = {
  url: string;
  isArchive: boolean;
  repoId?: string;
  branch?: string;
};

export type ScanStart = {
  repo: string;
  startBranch?: string;
  provider?: SourceProviderValue;
  repoId?: string;
};

export const scanStartOf = ({ url, isArchive, repoId, branch }: ScannedCode): ScanStart =>
  isArchive ? { repo: url, provider: "upload", repoId } : { repo: url, startBranch: branch };
