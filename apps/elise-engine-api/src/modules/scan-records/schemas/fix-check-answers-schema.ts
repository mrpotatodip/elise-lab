import { z } from "zod";
import { FIX_CHECK_ANSWER_VALUES } from "@repo/contracts/elise";

export const FixCheckAnswersSchema = z.object({ answers: z.array(z.unknown()) });

export const FixCheckAnswerSchema = z.object({
  fingerprint: z.string().min(1),
  answer: z.enum(FIX_CHECK_ANSWER_VALUES),
  file: z.string().min(1).optional().catch(undefined),
  line: z.number().int().positive().optional().catch(undefined),
  reason: z.string().min(1).optional().catch(undefined),
});
