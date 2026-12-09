import { Schema } from "effect";
import { CHEF_TICKET_STATUS_VALUES } from "../enums";

export const ChefCriterionSchema = Schema.Struct({
  number: Schema.Int,
  text: Schema.String,
  // Null until finish_ticket reports it.
  met: Schema.NullOr(Schema.Boolean),
});

export const ChefTicketSchema = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  description: Schema.String,
  status: Schema.Literal(...CHEF_TICKET_STATUS_VALUES),
  // Open, and every Ticket it waits for is done.
  ready: Schema.Boolean,
  // Started, and a Decision it carries out has changed since its text was written.
  affected: Schema.Boolean,
  blockedBy: Schema.Array(Schema.Int),
  decisions: Schema.Array(Schema.String),
  criteria: Schema.Array(ChefCriterionSchema),
  branch: Schema.NullOr(Schema.String),
  pullRequest: Schema.NullOr(Schema.String),
});

export type ChefCriterion = Schema.Schema.Type<typeof ChefCriterionSchema>;
export type ChefTicket = Schema.Schema.Type<typeof ChefTicketSchema>;
