import { Tool } from "@effect/ai";
import {
  CHEF_CRITERIA_MAX,
  CHEF_QUESTION_TITLE_MAX,
  CHEF_SPEC_BODY_MAX,
  CHEF_TICKET_STATUS_VALUES,
  CHEF_TICKETS_MAX,
  ChefSpecRevisionSchema,
  ChefTicketSchema,
} from "@repo/contracts/chef";
import { Schema } from "effect";
import { ToolFailureSchema } from "./tool-failure";

export const WaitForAction = Tool.make("wait_for_action", {
  description: [
    "Wait for the user to press a button in the Chef page: Make spec, Make tickets or Keep going.",
    "Call it when you have nothing left to ask.",
    'On "waiting", call it again at once, and never give up.',
    'On "action", do what the returned `instructions` say, with the user\'s `note`, then call it again.',
    'On "end_turn", end your turn: the next button press starts you again.',
  ].join(" "),
  parameters: { sessionId: Schema.UUID },
  success: Schema.Union(
    Schema.Struct({ status: Schema.Literal("end_turn") }),
    Schema.Struct({ status: Schema.Literal("waiting") }),
    Schema.Struct({
      status: Schema.Literal("action"),
      action: Schema.Literal("make_spec", "make_tickets", "keep_going"),
      note: Schema.String,
      instructions: Schema.String,
    }),
  ),
  failure: ToolFailureSchema,
});

const Line = Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(CHEF_QUESTION_TITLE_MAX));
const Prose = Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(CHEF_SPEC_BODY_MAX));
const TicketNumber = Schema.Int.pipe(Schema.between(1, CHEF_TICKETS_MAX));

export const WriteSpec = Tool.make("write_spec", {
  description: [
    "Write the Spec of a Session, in markdown, after the user pressed Make spec.",
    "On a Session that has a Spec this writes a new revision; calling it again before the next Make spec rewrites that one.",
    "Chef keeps the Session's Decisions with the revision, so don't copy them into the body.",
  ].join(" "),
  parameters: { sessionId: Schema.UUID, title: Line, body: Prose },
  success: Schema.Struct({ revision: Schema.Int }),
  failure: ToolFailureSchema,
});

export const GetSpec = Tool.make("get_spec", {
  description: [
    "The Spec of a Session with its Decisions, each with the user's Answer, note and Round comment.",
    "Without `revision`, the latest. `understood` false means a Decision was reopened since: ask the user before you build.",
  ].join(" "),
  parameters: { sessionId: Schema.UUID, revision: Schema.optional(Schema.Int) },
  success: Schema.Struct({
    ...ChefSpecRevisionSchema.fields,
    latestRevision: Schema.Int,
    understood: Schema.Boolean,
  }),
  failure: ToolFailureSchema,
});

const NewTicketSchema = Schema.Struct({
  number: TicketNumber.annotations({ description: "1, 2, ... in build order; reuse a number to rewrite that Ticket" }),
  title: Line,
  description: Prose.annotations({ description: "What to build" }),
  criteria: Schema.Array(Line).pipe(Schema.minItems(1), Schema.maxItems(CHEF_CRITERIA_MAX)),
  blockedBy: Schema.Array(TicketNumber).annotations({ description: "The Tickets it waits for, [] for none" }),
  decisions: Schema.Array(Schema.String).annotations({ description: "The ids of the Decisions it carries out" }),
});

export const WriteTickets = Tool.make("write_tickets", {
  description: [
    "Write the Tickets of the latest Spec revision, after the user pressed Make tickets.",
    "On a new revision, read list_tickets first: send the open Tickets that change and any new ones.",
    "A Ticket that is in progress, in review or done is never changed and comes back in `kept`.",
  ].join(" "),
  parameters: {
    sessionId: Schema.UUID,
    tickets: Schema.Array(NewTicketSchema).pipe(Schema.minItems(1), Schema.maxItems(CHEF_TICKETS_MAX)),
  },
  success: Schema.Struct({ written: Schema.Array(Schema.Int), kept: Schema.Array(Schema.Int) }),
  failure: ToolFailureSchema,
});

export const ListTickets = Tool.make("list_tickets", {
  description: [
    "The Tickets of a Session. `ready` ones are open and every Ticket they wait for is done: build them, at the same time if you can.",
    "`affected` marks a started Ticket whose Decisions changed since it was written.",
    "`byHand` marks a Ticket the owner added on the page.",
  ].join(" "),
  parameters: { sessionId: Schema.UUID },
  success: Schema.Struct({ tickets: Schema.Array(ChefTicketSchema) }),
  failure: ToolFailureSchema,
});

const StatusResult = Schema.Struct({ status: Schema.Literal(...CHEF_TICKET_STATUS_VALUES) });

export const StartTicket = Tool.make("start_ticket", {
  description: "Mark a Ticket in progress on the branch you build it on.",
  parameters: { sessionId: Schema.UUID, ticket: TicketNumber, branch: Line },
  success: StatusResult,
  failure: ToolFailureSchema,
});

export const FinishTicket = Tool.make("finish_ticket", {
  description: [
    'Report a started Ticket: every acceptance criterion as met or not, and the status you ask for ("in_review" or "done").',
    "A Ticket with an unmet criterion is not done: asking for done then leaves it in progress.",
  ].join(" "),
  parameters: {
    sessionId: Schema.UUID,
    ticket: TicketNumber,
    status: Schema.Literal("in_review", "done"),
    criteria: Schema.Array(Schema.Struct({ number: Schema.Int, met: Schema.Boolean })),
    pullRequest: Schema.optional(
      Schema.String.pipe(Schema.pattern(/^https:\/\/\S+$/), Schema.maxLength(CHEF_QUESTION_TITLE_MAX)),
    ),
  },
  success: StatusResult,
  failure: ToolFailureSchema,
});
