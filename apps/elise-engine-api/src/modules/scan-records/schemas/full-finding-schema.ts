import { z } from "zod";
import { ConfirmedFindingRecordSchema, NeedsValidationFindingRecordSchema } from "@repo/contracts/elise";

const RejectedSchema = z.object({ verdict: z.literal("rejected") });

export const FullFindingsSchema = z.array(
  z.discriminatedUnion("verdict", [ConfirmedFindingRecordSchema, NeedsValidationFindingRecordSchema, RejectedSchema]),
);

export type FullFinding = Exclude<z.infer<typeof FullFindingsSchema>[number], { verdict: "rejected" }>;
