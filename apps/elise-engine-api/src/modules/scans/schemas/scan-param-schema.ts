import { z } from "zod";
import { SCAN_SERVABLE_FILES } from "#/constants";
import { ScanIdParamSchema } from "#/schemas";

export const ScanFileParamSchema = ScanIdParamSchema.extend({
  file: z.enum(SCAN_SERVABLE_FILES).meta({ example: "REPORT.md" }),
});

export type ScanFileParam = z.infer<typeof ScanFileParamSchema>;
