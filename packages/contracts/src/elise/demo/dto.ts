import { z } from "zod";

export const DemoAppSchema = z.object({
  name: z.string().min(1),
  url: z.url(),
  authors: z.string().min(1),
  license: z.string().min(1),
  licenseUrl: z.url(),
});

export const DemoSchema = z.object({
  repoId: z.uuid(),
  scanId: z.string(),
  created: z.boolean(),
  app: DemoAppSchema,
});

export const DemoPromptSchema = z.object({ answered: z.boolean() });

export type DemoApp = z.infer<typeof DemoAppSchema>;
export type Demo = z.infer<typeof DemoSchema>;
export type DemoPrompt = z.infer<typeof DemoPromptSchema>;
