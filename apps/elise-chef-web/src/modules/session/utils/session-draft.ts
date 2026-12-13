import { type ChefAnswerKindValue, type ChefQuestion, SubmitChefRoundBodySchema } from "@repo/contracts/chef";
import { Option, Schema } from "effect";

export type SessionDraftAnswer = {
  id: string;
  kind: ChefAnswerKindValue | null;
  text: string;
  note: string;
};

export type SessionDraft = { answers: SessionDraftAnswer[]; comment: string };

const decodeSubmit = Schema.decodeUnknownOption(SubmitChefRoundBodySchema);

export const emptyDraft = (questions: readonly ChefQuestion[]): SessionDraft => ({
  answers: questions.map(({ id }) => ({ id, kind: null, text: "", note: "" })),
  comment: "",
});

export const submitBodyOf = ({ answers, comment }: SessionDraft) =>
  Option.getOrNull(
    decodeSubmit({
      answers: answers.map(({ id, kind, text, note }) => ({
        id,
        kind,
        text: kind === "own" ? text : undefined,
        note: note.trim() ? note : undefined,
      })),
      comment,
    }),
  );
