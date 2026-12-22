import { z } from "zod";
import { ScanOptionsSchema as ContractScanOptionsSchema } from "@repo/contracts/elise";
import { documentFields } from "#/lib/document-fields";

export const ScanOptionsSchema = documentFields(ContractScanOptionsSchema, {
  skill: { example: "lite" },
  model: { example: "claude-haiku-5-5" },
  effort: { example: "high" },
  profile: { example: "standard" },
  maxBudgetUsd: { example: 1 },
}).extend({
  ownModel: z.boolean().optional(),
  fixCheckFindings: z.array(z.string()).optional(),
  checkAgain: z.boolean().optional(),
  diffBase: z.string().optional(),
});

export type ScanOptions = z.infer<typeof ScanOptionsSchema>;
