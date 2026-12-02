import type { z } from "zod";
import { DEFAULT_SOURCE_PROVIDER_ID, sourceProviderOf, type SourceProviderId } from "#/providers/registry";

export const checkRepoAddress = (body: { provider?: SourceProviderId; repo: string }, ctx: z.RefinementCtx): void => {
  const provider = sourceProviderOf(body.provider ?? DEFAULT_SOURCE_PROVIDER_ID);
  if (!provider.addressPattern.test(body.repo))
    ctx.addIssue({ code: "custom", path: ["repo"], message: provider.addressMessage });
};

export const checkArchiveSource = (
  body: { provider?: SourceProviderId; archive_id?: string; ref?: string },
  ctx: z.RefinementCtx,
): void => {
  const isArchive = sourceProviderOf(body.provider ?? DEFAULT_SOURCE_PROVIDER_ID).capabilities.isArchive;
  const issue = (field: string, message: string) =>
    ctx.addIssue({ code: "custom", path: [field], message: `${field}: ${message}` });
  if (!isArchive) {
    if (body.archive_id !== undefined) issue("archive_id", "only an upload app takes a zip");
    return;
  }
  if (body.archive_id === undefined) issue("archive_id", "pick the zip of the upload app to scan");
  if (body.ref !== undefined) issue("ref", "an upload app has no branches; pick a zip with archive_id");
};
