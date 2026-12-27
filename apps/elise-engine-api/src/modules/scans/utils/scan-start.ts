import type { ScanStartHint } from "@repo/db-elise";
import { z } from "zod";
import type { ScanStart } from "#/modules/scan-ledger";

export const START_HINT_HEADER = "x-elise-start-hint";

const MAX_HINT_LENGTH = 200;

const StartHintSchema = z.strictObject({
  cliVersion: z.string().regex(/^[0-9A-Za-z.+-]{1,32}$/),
  terminal: z.boolean(),
  json: z.boolean(),
  agent: z.string().regex(/^[a-z0-9-]{1,32}$/),
});

export const startHintOf = (header: string | undefined): ScanStartHint | undefined => {
  if (header === undefined || header.length > MAX_HINT_LENGTH) return undefined;
  try {
    const parsed = StartHintSchema.safeParse(JSON.parse(header));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};

export const scanStartOf = (
  userId: string | undefined,
  cliAccessId: string | undefined,
  hintHeader?: string,
): ScanStart | undefined => {
  if (userId === undefined) return undefined;
  if (cliAccessId === undefined) return { channel: "dashboard", userId };
  const hint = startHintOf(hintHeader);
  return hint === undefined ? { channel: "cli", userId, cliAccessId } : { channel: "cli", userId, cliAccessId, hint };
};
