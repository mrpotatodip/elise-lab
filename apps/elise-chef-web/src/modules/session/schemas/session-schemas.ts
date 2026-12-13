import { CHEF_ANSWER_KIND_VALUES, CHEF_SESSION_TOPIC_MAX, CHEF_TEXT_MAX } from "@repo/contracts/chef";
import { Schema } from "effect";
import { requiredText, textUpTo } from "#/lib/form-schema";

const DraftAnswer = Schema.Struct({
  id: Schema.String,
  kind: Schema.NullOr(Schema.Literal(...CHEF_ANSWER_KIND_VALUES)).pipe(
    Schema.filter((kind) => kind !== null || "Choose an answer."),
  ),
  text: textUpTo(CHEF_TEXT_MAX),
  note: textUpTo(CHEF_TEXT_MAX),
}).pipe(
  Schema.filter(
    ({ kind, text }) => kind !== "own" || text.trim() !== "" || { path: ["text"], message: "Write your answer." },
  ),
);

export const SessionDraftSchema = Schema.standardSchemaV1(
  Schema.Struct({ answers: Schema.mutable(Schema.Array(DraftAnswer)), comment: textUpTo(CHEF_TEXT_MAX) }),
);

export const SessionNewSchema = Schema.standardSchemaV1(
  Schema.Struct({
    codebase: Schema.String,
    topic: requiredText(CHEF_SESSION_TOPIC_MAX, "Write what you want to plan."),
  }),
);

export const SessionNoteSchema = Schema.standardSchemaV1(Schema.Struct({ note: textUpTo(CHEF_TEXT_MAX) }));
