import { z } from "zod";

// -----
// The app the Demo Repo's stored Scan read, with the people and
// the licence the demo page credits.
// -----
export const DemoAppSchema = z.object({
  name: z.string().min(1),
  url: z.url(),
  authors: z.string().min(1),
  license: z.string().min(1),
  licenseUrl: z.url(),
});

// -----
// POST /repos/demo: where the Account's Demo Repo and its Scan
// are. created is true when this call made the copy.
// -----
export const DemoSchema = z.object({
  repoId: z.uuid(),
  scanId: z.string(),
  created: z.boolean(),
  app: DemoAppSchema,
});

// -----
// GET and PUT /repos/demo/prompt: whether the Account has
// answered the demo prompt, by a Skip or by opening the demo.
// -----
export const DemoPromptSchema = z.object({ answered: z.boolean() });

export type DemoApp = z.infer<typeof DemoAppSchema>;
export type Demo = z.infer<typeof DemoSchema>;
export type DemoPrompt = z.infer<typeof DemoPromptSchema>;
