import { Schema } from "effect";
import { ChefRoundSchema } from "../round";

export const ChefCodebaseSchema = Schema.Struct({
  remote: Schema.NonEmptyTrimmedString.annotations({ description: "The git remote URL of the checkout" }),
  path: Schema.NonEmptyTrimmedString.annotations({ description: "The absolute path of the checkout" }),
});

export const ChefSessionSchema = Schema.Struct({
  id: Schema.UUID,
  topic: Schema.String,
  codebase: ChefCodebaseSchema,
  rounds: Schema.Array(ChefRoundSchema),
});

export const ChefSessionResponseSchema = Schema.Struct({ data: ChefSessionSchema, error: Schema.Null });

export type ChefCodebase = Schema.Schema.Type<typeof ChefCodebaseSchema>;
export type ChefSession = Schema.Schema.Type<typeof ChefSessionSchema>;
export type ChefSessionResponse = Schema.Schema.Type<typeof ChefSessionResponseSchema>;
