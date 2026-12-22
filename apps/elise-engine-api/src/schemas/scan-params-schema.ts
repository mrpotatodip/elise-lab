import { z } from "zod";
import { SCAN_KEY_SOURCE_VALUES, SCAN_KIND_VALUES } from "@repo/contracts/elise";
import { ScanOptionsSchema } from "./scan-options-schema";

export const ScanParamsSchema = z.object({
  scanId: z.string(),
  accountId: z.string(),
  repo: z.string(),
  ref: z.string().optional(),
  options: ScanOptionsSchema,
  keySource: z.enum(SCAN_KEY_SOURCE_VALUES).optional(),
  runnerId: z.uuid().optional(),
  resumesScanId: z.string().optional(),
  fixCheckOf: z.string().optional(),
  kind: z.enum(SCAN_KIND_VALUES).optional(),
  createdAt: z.string(),
});

export type ScanParams = z.infer<typeof ScanParamsSchema>;
