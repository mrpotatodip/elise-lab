import { z } from "zod";
import { CrossCheckCitationSchema } from "@repo/contracts/elise";

export const CitationsSchema = z.array(CrossCheckCitationSchema);

export const JobRepoIdsSchema = z.object({ repos: z.array(z.object({ repoId: z.uuid() })) });
