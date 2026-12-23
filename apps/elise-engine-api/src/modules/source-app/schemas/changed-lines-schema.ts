import { z } from "zod";

const SpanSchema = z.tuple([z.number().int(), z.number().int()]);

export const ChangedLinesSchema = z.object({
  base: z.string(),
  head: z.string(),
  files: z.array(
    z.object({
      path: z.string(),
      oldPath: z.string().optional(),
      added: z.array(SpanSchema),
      changed: z.array(SpanSchema),
      removed: z.array(z.object({ from: z.number().int(), to: z.number().int(), after: z.number().int() })),
    }),
  ),
});

export type ChangedLines = z.infer<typeof ChangedLinesSchema>;
