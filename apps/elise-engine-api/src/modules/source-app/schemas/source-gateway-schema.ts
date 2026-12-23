import { z } from "zod";

export const RedeemResponseSchema = z.object({ installId: z.union([z.string(), z.number()]).transform(String) });

const RepoEntrySchema = z.union([
  z.string(),
  z.object({ full_name: z.string() }).transform((entry) => entry.full_name),
  z.object({ fullName: z.string() }).transform((entry) => entry.fullName),
]);

export const TokenResponseSchema = z.object({ token: z.string(), repos: z.array(RepoEntrySchema).default([]) });

export const PullHeadSchema = z.object({
  headSha: z.string().min(1),
  headRepo: z.string().nullish(),
  base: z.string().min(1),
});
