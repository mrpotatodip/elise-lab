import { Schema } from "effect";
import { CHEF_DECISION_STATE_VALUES } from "../enums";

export const ChefDecisionAnswerSchema = Schema.Struct({
  kind: Schema.Literal("accept", "own"),
  text: Schema.String,
  note: Schema.optional(Schema.String),
});

export const ChefDecisionSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  state: Schema.Literal(...CHEF_DECISION_STATE_VALUES),
  dependsOn: Schema.Array(Schema.String),
  answer: Schema.NullOr(ChefDecisionAnswerSchema),
  reopenReason: Schema.NullOr(Schema.String),
});

export const ReopenChefDecisionBodySchema = Schema.Struct({ id: Schema.NonEmptyTrimmedString });

export type ChefDecisionAnswer = Schema.Schema.Type<typeof ChefDecisionAnswerSchema>;
export type ChefDecision = Schema.Schema.Type<typeof ChefDecisionSchema>;
export type ReopenChefDecisionBody = Schema.Schema.Type<typeof ReopenChefDecisionBodySchema>;
