import { Schema } from "effect";
import { ChefDecisionAnswerSchema } from "../decision";

export const ChefSpecDecisionSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  answer: ChefDecisionAnswerSchema,
  // The owner's comment on the Round that settled it.
  comment: Schema.String,
});

export const ChefSpecRevisionSchema = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  body: Schema.String,
  decisions: Schema.Array(ChefSpecDecisionSchema),
  writtenAt: Schema.String,
});

export type ChefSpecDecision = Schema.Schema.Type<typeof ChefSpecDecisionSchema>;
export type ChefSpecRevision = Schema.Schema.Type<typeof ChefSpecRevisionSchema>;
