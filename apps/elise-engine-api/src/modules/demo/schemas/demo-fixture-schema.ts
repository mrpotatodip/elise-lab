import { z } from "zod";
import {
  DemoAppSchema,
  SCAN_EFFORTS,
  SCAN_PROFILES,
  SCAN_RECORDED_MODELS,
  ScanUsageSchema,
  TraceEntrySchema,
} from "@repo/contracts/elise";
import { SCAN_REPORT_FILES } from "#/constants";
import { FullFindingsSchema } from "#/modules/scan-records/schemas";

export const DemoFixtureSchema = z.object({
  app: DemoAppSchema.extend({ slug: z.string().regex(/^[a-z0-9-]+$/) }),
  scan: z.object({
    commitSha: z.string().regex(/^[0-9a-f]{40}$/),
    branch: z.string().min(1),
    profile: z.enum(SCAN_PROFILES),
    model: z.enum(SCAN_RECORDED_MODELS),
    effort: z.enum(SCAN_EFFORTS),
    maxBudgetUsd: z.number().positive(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime(),
    usage: ScanUsageSchema.nullable(),
  }),
  candidateFindings: z.number().int().min(0),
  trace: z.array(TraceEntrySchema.omit({ id: true })),
  foundAt: z.record(z.string(), z.iso.datetime()),
  findings: FullFindingsSchema,
  files: z.partialRecord(z.enum(SCAN_REPORT_FILES), z.string()),
});
