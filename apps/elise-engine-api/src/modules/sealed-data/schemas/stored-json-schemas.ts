import { z } from "zod";
import { AttackPathStepSchema, FindingPlainSchema, MissingRepoSchema } from "@repo/contracts/elise";

const storedJsonOf = <Schema extends z.ZodType>(schema: Schema) =>
  z.string().transform((text): z.output<Schema> | undefined => {
    try {
      const parsed = schema.safeParse(JSON.parse(text));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  });

export const PlainJsonSchema = storedJsonOf(FindingPlainSchema);

export const MissingRepoJsonSchema = storedJsonOf(MissingRepoSchema);

export const AttackPathJsonSchema = storedJsonOf(z.array(AttackPathStepSchema).min(1));
