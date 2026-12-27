import type { ScanStartHint } from "@repo/db-elise";
import { z } from "zod";
import { START_HINT_HEADER, START_HINT_MAX_LENGTH } from "#/modules/scans/constants";
import { AccountHeaderSchema } from "#/schemas";

const StartHintSchema: z.ZodType<ScanStartHint> = z.strictObject({
  cliVersion: z.string().regex(/^[0-9A-Za-z.+-]{1,32}$/),
  terminal: z.boolean(),
  json: z.boolean(),
  agent: z.string().regex(/^[a-z0-9-]{1,32}$/),
});

const hintOf = (raw: string | undefined): ScanStartHint | undefined => {
  if (raw === undefined || raw.length > START_HINT_MAX_LENGTH) return undefined;
  try {
    const parsed = StartHintSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};

export const ScanStartHeaderSchema = AccountHeaderSchema.extend({
  [START_HINT_HEADER]: z.string().optional().transform(hintOf).meta({
    description:
      "What the CLI says about how it started the Scan, as JSON: `cliVersion`, `terminal` (yes or no), `json` (yes or no) and `agent` (a known Coding agent or `unknown`). Used for counting only. A missing, oversized or malformed value is ignored and never fails the request.",
    example: '{"cliVersion":"0.28.0","terminal":true,"json":false,"agent":"unknown"}',
  }),
});
