import { z } from "zod";

export const RunnerWaitSchema = z.object({ mailbox: z.string() });

export type RunnerWait = z.infer<typeof RunnerWaitSchema>;
