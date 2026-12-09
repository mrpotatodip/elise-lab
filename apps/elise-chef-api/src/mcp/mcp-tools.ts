import { Tool, Toolkit } from "@effect/ai";
import { ChefAnswerSchema, ChefCodebaseSchema, ChefQuestionSchema } from "@repo/contracts/chef";
import { CHEF_ROUND_QUESTIONS_MAX, CHEF_SESSION_TOPIC_MAX } from "@repo/contracts/chef";
import { Effect, Schema } from "effect";
import type { ChefDeps } from "#/deps";
import { type ChefFailure, type DbError, dbErrorsAreDefects } from "#/errors";
import { waitForActionSvc } from "#/modules/action/action-services";
import { getSpecSvc, writeSpecSvc } from "#/modules/spec/spec-services";
import { finishTicketSvc, listTicketsSvc, startTicketSvc, writeTicketsSvc } from "#/modules/ticket/ticket-services";
import { FinishTicket, GetSpec, ListTickets, StartTicket, WaitForAction, WriteSpec, WriteTickets } from "./build-tools";
import { readFrontierSvc, recordDecisionSvc, reopenDecisionSvc } from "#/modules/decision/decision-services";
import { addGlossaryTermSvc, exportDocsSvc, importDocsSvc, writeAdrSvc } from "#/modules/doc/doc-services";
import { askRoundSvc, startSessionSvc } from "#/modules/session/session-services";
import { GetFrontier, RecordDecision, ReopenDecision } from "./decision-tools";
import { AddGlossaryTerm, ExportDocs, ImportDocs, WriteAdr } from "./doc-tools";

const ToolFailureSchema = Schema.Struct({ message: Schema.String });

const QuestionListSchema = Schema.Array(ChefQuestionSchema).pipe(
  Schema.minItems(1),
  Schema.maxItems(CHEF_ROUND_QUESTIONS_MAX),
  Schema.filter((questions) => new Set(questions.map((question) => question.id)).size === questions.length, {
    message: () => "Two Questions of one Round have the same id",
    jsonSchema: {},
  }),
);

const StartSession = Tool.make("start_session", {
  description:
    "Start a Chef Session for one topic in one Codebase. Give the user the returned url and follow the returned instructions.",
  parameters: {
    ...ChefCodebaseSchema.fields,
    topic: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(CHEF_SESSION_TOPIC_MAX)),
  },
  success: Schema.Struct({ sessionId: Schema.String, url: Schema.String, instructions: Schema.String }),
  failure: ToolFailureSchema,
});

const AskRound = Tool.make("ask_round", {
  description: [
    "Ask the user one Round of Questions in the Chef page and wait for the Answers.",
    "Send `questions` to ask a new Round.",
    'If the result has status "asked", end your turn: the Answers arrive in your next message.',
    'If the result has status "waiting", the user has not submitted yet: call again at once',
    'with only `sessionId` and `round`, and keep calling until the status is "answered".',
    'An Answer of kind "accept" takes your recommendation, "own" carries the user\'s text,',
    'and "defer" means ask that Question again in the next Round.',
  ].join(" "),
  parameters: {
    sessionId: Schema.UUID,
    questions: Schema.optional(QuestionListSchema),
    round: Schema.optional(Schema.Int),
  },
  success: Schema.Union(
    Schema.Struct({ status: Schema.Literal("asked"), round: Schema.Int }),
    Schema.Struct({ status: Schema.Literal("waiting"), round: Schema.Int }),
    Schema.Struct({
      status: Schema.Literal("answered"),
      round: Schema.Int,
      answers: Schema.Array(ChefAnswerSchema),
      comment: Schema.String,
    }),
  ),
  failure: ToolFailureSchema,
});

export const chefToolkit = Toolkit.make(
  StartSession,
  AskRound,
  RecordDecision,
  ReopenDecision,
  GetFrontier,
  AddGlossaryTerm,
  WriteAdr,
  ExportDocs,
  ImportDocs,
  WaitForAction,
  WriteSpec,
  GetSpec,
  WriteTickets,
  ListTickets,
  StartTicket,
  FinishTicket,
);

const forAgent = <A>(effect: Effect.Effect<A, ChefFailure | DbError>) =>
  effect.pipe(
    dbErrorsAreDefects,
    Effect.mapError(({ message }) => ({ message })),
  );

export const chefToolHandlers = (deps: ChefDeps) =>
  chefToolkit.toLayer({
    start_session: ({ remote, path, topic }) => forAgent(startSessionSvc(deps, { remote, path }, topic)),
    ask_round: (request) => forAgent(askRoundSvc(deps, request)),
    record_decision: (request) => forAgent(recordDecisionSvc(deps, request)),
    reopen_decision: ({ sessionId, id, reason }) => forAgent(reopenDecisionSvc(deps, sessionId, id, reason)),
    get_frontier: ({ sessionId }) => forAgent(readFrontierSvc(deps, sessionId)),
    add_glossary_term: (request) => forAgent(addGlossaryTermSvc(deps, request)),
    write_adr: (request) => forAgent(writeAdrSvc(deps, request)),
    export_docs: ({ sessionId }) => forAgent(exportDocsSvc(deps, sessionId)),
    import_docs: (request) => forAgent(importDocsSvc(deps, request)),
    wait_for_action: ({ sessionId }) => forAgent(waitForActionSvc(deps, sessionId)),
    write_spec: (request) => forAgent(writeSpecSvc(deps, request)),
    get_spec: (request) => forAgent(getSpecSvc(deps, request)),
    write_tickets: (request) => forAgent(writeTicketsSvc(deps, request)),
    list_tickets: ({ sessionId }) => forAgent(listTicketsSvc(deps, sessionId)),
    start_ticket: (request) => forAgent(startTicketSvc(deps, request)),
    finish_ticket: (request) => forAgent(finishTicketSvc(deps, request)),
  });
