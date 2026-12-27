import type { ScanStartHint } from "@repo/db-elise";
import type { ScanStart } from "#/modules/scan-ledger";

export const scanStartOf = (
  userId: string | undefined,
  cliAccessId: string | undefined,
  hint?: ScanStartHint,
): ScanStart | undefined => {
  if (userId === undefined) return undefined;
  if (cliAccessId === undefined) return { channel: "dashboard", userId };
  return hint === undefined ? { channel: "cli", userId, cliAccessId } : { channel: "cli", userId, cliAccessId, hint };
};
