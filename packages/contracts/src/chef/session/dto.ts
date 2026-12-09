import { Schema } from "effect";
import { CHEF_SESSION_TOPIC_MAX } from "../constants";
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
  // The helper that runs the agent; null when an agent was started by hand.
  helperId: Schema.NullOr(Schema.UUID),
  agentError: Schema.NullOr(Schema.String),
});

export const StartChefSessionBodySchema = Schema.Struct({
  helperId: Schema.UUID,
  path: Schema.NonEmptyString,
  topic: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(CHEF_SESSION_TOPIC_MAX)),
});

export const StartChefSessionResponseSchema = Schema.Struct({
  data: Schema.Struct({ sessionId: Schema.UUID }),
  error: Schema.Null,
});

export const ChefSessionResponseSchema = Schema.Struct({ data: ChefSessionSchema, error: Schema.Null });

export type ChefCodebase = Schema.Schema.Type<typeof ChefCodebaseSchema>;
export type ChefSession = Schema.Schema.Type<typeof ChefSessionSchema>;
export type ChefSessionResponse = Schema.Schema.Type<typeof ChefSessionResponseSchema>;
export type StartChefSessionBody = Schema.Schema.Type<typeof StartChefSessionBodySchema>;
export type StartChefSessionResponse = Schema.Schema.Type<typeof StartChefSessionResponseSchema>;
