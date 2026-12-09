import { Schema } from "effect";
import { CHEF_SESSION_TOPIC_MAX } from "../constants";
import { ChefDecisionSchema } from "../decision";
import { ChefDocsSchema } from "../doc";
import { CHEF_ACTION_VALUES, CHEF_AGENT_STATE_VALUES } from "../enums";
import { ChefRoundSchema } from "../round";
import { ChefSpecRevisionSchema } from "../spec";
import { ChefTicketSchema } from "../ticket";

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
  helperId: Schema.NullOr(Schema.UUID),
  agentError: Schema.NullOr(Schema.String),
  agent: Schema.Literal(...CHEF_AGENT_STATE_VALUES),
  answersUnconfirmed: Schema.Boolean,
  understood: Schema.Boolean,
  actions: Schema.Array(Schema.Literal(...CHEF_ACTION_VALUES)),
  specs: Schema.Array(ChefSpecRevisionSchema),
  tickets: Schema.Array(ChefTicketSchema),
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
export type StartChefSessionBody = Schema.Schema.Type<typeof StartChefSessionBodySchema>;
export type StartChefSessionResponse = Schema.Schema.Type<typeof StartChefSessionResponseSchema>;
