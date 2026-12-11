import { Schema } from "effect";
import { CHEF_CRITERIA_MAX, CHEF_QUESTION_TITLE_MAX, CHEF_SPEC_BODY_MAX, CHEF_TICKETS_MAX } from "../constants";
import { CHEF_TICKET_STATUS_VALUES } from "../enums";

export const ChefCriterionSchema = Schema.Struct({
  number: Schema.Int,
  text: Schema.String,
  met: Schema.NullOr(Schema.Boolean),
});

export const ChefTicketSchema = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  description: Schema.String,
  status: Schema.Literal(...CHEF_TICKET_STATUS_VALUES),
  ready: Schema.Boolean,
  affected: Schema.Boolean,
  byHand: Schema.Boolean,
  blockedBy: Schema.Array(Schema.Int),
  decisions: Schema.Array(Schema.String),
  criteria: Schema.Array(ChefCriterionSchema),
  branch: Schema.NullOr(Schema.String),
  pullRequest: Schema.NullOr(Schema.String),
});

export const AddChefTicketBodySchema = Schema.Struct({
  title: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(CHEF_QUESTION_TITLE_MAX)),
  description: Schema.String.pipe(Schema.maxLength(CHEF_SPEC_BODY_MAX)),
  criteria: Schema.Array(Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(CHEF_QUESTION_TITLE_MAX))).pipe(
    Schema.minItems(1),
    Schema.maxItems(CHEF_CRITERIA_MAX),
  ),
  blockedBy: Schema.Array(Schema.Int.pipe(Schema.between(1, CHEF_TICKETS_MAX))),
  decisions: Schema.Array(Schema.String),
});

export const AddChefTicketResponseSchema = Schema.Struct({
  data: Schema.Struct({ number: Schema.Int }),
  error: Schema.Null,
});

export type ChefCriterion = Schema.Schema.Type<typeof ChefCriterionSchema>;
export type ChefTicket = Schema.Schema.Type<typeof ChefTicketSchema>;
export type AddChefTicketBody = Schema.Schema.Type<typeof AddChefTicketBodySchema>;
