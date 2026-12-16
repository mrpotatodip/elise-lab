import type { CrossCheckVerdict } from "@repo/contracts/elise";
import { sourceProviderOfAddress } from "#/providers/registry";

export const crossCheckRepoLabel = (crossCheck: CrossCheckVerdict, repoId: string): string | null => {
  const address = crossCheck.repos?.find((named) => named.repoId === repoId)?.repo;
  return address === undefined ? null : (sourceProviderOfAddress(address)?.address.nameOf(address) ?? address);
};
