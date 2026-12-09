import { Tool } from "@effect/ai";
import { ChefDecisionSchema, ChefQuestionSchema } from "@repo/contracts/chef";
import { Schema } from "effect";

const ToolFailureSchema = Schema.Struct({ message: Schema.String });

const DecisionId = ChefQuestionSchema.fields.id;

export const RecordDecision = Tool.make("record_decision", {
  description: [
    "Record one Decision of a Session and the Decisions it depends on.",
    "Its id is the id of the Question that asks it; an Answer that accepts or writes its own settles it.",
    "Record each settled Decision after a Round, and the ones you can already see coming.",
    "`dependsOn` replaces what was recorded before; each id in it must be recorded already.",
  ].join(" "),
  parameters: {
    sessionId: Schema.UUID,
    id: DecisionId,
    title: ChefQuestionSchema.fields.title,
    dependsOn: Schema.Array(DecisionId),
  },
  success: Schema.Struct({ id: Schema.String }),
  failure: ToolFailureSchema,
});

export const ReopenDecision = Tool.make("reopen_decision", {
  description: [
    "Reopen a settled Decision when something shows it was wrong.",
    "It goes back on the Frontier, and the settled Decisions under it are marked to check.",
    "The user sees your reason.",
  ].join(" "),
  parameters: { sessionId: Schema.UUID, id: DecisionId, reason: Schema.NonEmptyTrimmedString },
  success: Schema.Struct({ id: Schema.String }),
  failure: ToolFailureSchema,
});

export const GetFrontier = Tool.make("get_frontier", {
  description: [
    "The Frontier of a Session: the open Decisions whose prerequisite Decisions are all settled, which you can ask now.",
    "A Deferred one is on it: ask it again in the next Round under the same id.",
    "`toCheck` lists settled Decisions under a reopened one: ask each again, with its old `answer.text` as the recommendation.",
  ].join(" "),
  parameters: { sessionId: Schema.UUID },
  success: Schema.Struct({
    frontier: Schema.Array(ChefDecisionSchema),
    toCheck: Schema.Array(ChefDecisionSchema),
  }),
  failure: ToolFailureSchema,
});
