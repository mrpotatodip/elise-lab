import type { ScanStart } from "#/modules/scan-ledger";

export const scanStartOf = (userId: string | undefined, cliAccessId: string | undefined): ScanStart | undefined => {
  if (userId === undefined) return undefined;
  return cliAccessId === undefined ? { channel: "dashboard", userId } : { channel: "cli", userId, cliAccessId };
};
