import { z } from "zod";

export const RedeemResponseSchema = z.object({ installId: z.union([z.string(), z.number()]).transform(String) });

const RepoEntrySchema = z.union([
  z.string(),
  z.object({ full_name: z.string() }).transform((entry) => entry.full_name),
  z.object({ fullName: z.string() }).transform((entry) => entry.fullName),
]);

export const TokenResponseSchema = z.object({ token: z.string(), repos: z.array(RepoEntrySchema).default([]) });

export const PullHeadSchema = z.union([
  z.object({ head: z.object({ sha: z.string().min(1) }) }).transform((pull) => pull.head.sha),
  z.object({ head_sha: z.string().min(1) }).transform((pull) => pull.head_sha),
]);
