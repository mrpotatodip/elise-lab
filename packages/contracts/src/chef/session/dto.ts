import { Schema } from "effect";
import { ChefDecisionSchema } from "../decision";
import { ChefDocsSchema } from "../doc";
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
  decisions: Schema.Array(ChefDecisionSchema),
  docs: ChefDocsSchema,
});

export const ChefSessionResponseSchema = Schema.Struct({ data: ChefSessionSchema, error: Schema.Null });

export const ChefCodebaseSessionsSchema = Schema.Struct({
  ...ChefCodebaseSchema.fields,
  sessions: Schema.Array(
    Schema.Struct({
      id: Schema.UUID,
      topic: Schema.String,
      createdAt: Schema.String,
      openRound: Schema.NullOr(Schema.Int),
    }),
  ),
});

export const ChefSessionListResponseSchema = Schema.Struct({
  data: Schema.Array(ChefCodebaseSessionsSchema),
  error: Schema.Null,
});

export type ChefCodebase = Schema.Schema.Type<typeof ChefCodebaseSchema>;
export type ChefSession = Schema.Schema.Type<typeof ChefSessionSchema>;
export type ChefCodebaseSessions = Schema.Schema.Type<typeof ChefCodebaseSessionsSchema>;
export type ChefSessionResponse = Schema.Schema.Type<typeof ChefSessionResponseSchema>;
