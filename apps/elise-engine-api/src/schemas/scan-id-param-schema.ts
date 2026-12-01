import { z } from "zod";
import { SCANS_SCAN_ID_PATTERN } from "#/constants";

export const ScanIdParamSchema = z.object({
  scanId: z.string().regex(SCANS_SCAN_ID_PATTERN).meta({ example: "zd3u73nfd-06ac9c07-b80c-45da-8fc5-ece4768b5b22" }),
});

export type ScanIdParam = z.infer<typeof ScanIdParamSchema>;
