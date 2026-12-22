import { z } from "zod";

export const SOURCE_APP_SETUP_CODE_MAX = 200;

export const SourceAppInstallBodySchema = z.object({
  code: z.string().trim().min(1).max(SOURCE_APP_SETUP_CODE_MAX),
});

export const SourceAppInstallSchema = z.object({
  installId: z.string(),
  installedAt: z.iso.datetime(),
  uninstalledAt: z.iso.datetime().nullable(),
});

export const SourceAppInstallsSchema = z.object({ installs: z.array(SourceAppInstallSchema) });

export const SourceAppWebhookResultSchema = z.object({ handled: z.boolean() });

// -----
// The part of Source's `installation` webhook that Elise reads.
// The install id may arrive as a number or a string.
// -----
export const SourceAppInstallationEventSchema = z.object({
  action: z.string(),
  installation: z.object({ id: z.union([z.string(), z.number()]).transform(String) }),
});

export type SourceAppInstallBody = z.infer<typeof SourceAppInstallBodySchema>;
export type SourceAppInstall = z.infer<typeof SourceAppInstallSchema>;
export type SourceAppInstalls = z.infer<typeof SourceAppInstallsSchema>;
export type SourceAppInstallationEvent = z.infer<typeof SourceAppInstallationEventSchema>;
