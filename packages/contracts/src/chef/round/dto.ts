import { Schema } from "effect";
import { CHEF_QUESTION_ID_MAX, CHEF_QUESTION_TITLE_MAX, CHEF_TEXT_MAX } from "../constants";
import { CHEF_ANSWER_KIND_VALUES } from "../enums";

const QuestionId = Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(CHEF_QUESTION_ID_MAX));
const Text = Schema.String.pipe(Schema.maxLength(CHEF_TEXT_MAX));

export const ChefQuestionSchema = Schema.Struct({
  id: QuestionId.annotations({ description: "Short label, unique in the Round, such as Q1" }),
  title: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(CHEF_QUESTION_TITLE_MAX)),
  body: Schema.optional(Text),
  recommendation: Text.pipe(Schema.minLength(1)).annotations({
    description: "The answer you propose, worded so that 'yes' accepts it",
  }),
});

export const ChefAnswerSchema = Schema.Struct({
  id: QuestionId,
  kind: Schema.Literal(...CHEF_ANSWER_KIND_VALUES),
  text: Schema.optional(Text),
  note: Schema.optional(Text),
}).pipe(
  Schema.filter((answer) => answer.kind !== "own" || Boolean(answer.text?.trim()), {
    message: () => "Your own Answer needs text",
  }),
);

export const SubmitChefRoundBodySchema = Schema.Struct({
  answers: Schema.Array(ChefAnswerSchema),
  comment: Text,
});

export const ChefRoundSchema = Schema.Struct({
  number: Schema.Int,
  questions: Schema.Array(ChefQuestionSchema),
  answers: Schema.NullOr(Schema.Array(ChefAnswerSchema)),
  comment: Schema.String,
});

export type ChefQuestion = Schema.Schema.Type<typeof ChefQuestionSchema>;
export type ChefAnswer = Schema.Schema.Type<typeof ChefAnswerSchema>;
export type SubmitChefRoundBody = Schema.Schema.Type<typeof SubmitChefRoundBodySchema>;
export type ChefRound = Schema.Schema.Type<typeof ChefRoundSchema>;
