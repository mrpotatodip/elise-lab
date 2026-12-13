import { describe, expect, it } from "vitest";
import { SessionDraftSchema } from "#/modules/session/schemas/session-schemas";

const answered = { id: "Q1", kind: "accept", text: "", note: "" };

type AnswerInput = { id: string; kind: string | null; text: string; note: string };

const errorsOf = async (answer: AnswerInput, comment = "") => {
  const result = await SessionDraftSchema["~standard"].validate({ answers: [answer], comment });
  return (result.issues ?? []).map(({ path, message }) => [path?.join("."), message]);
};

describe("the draft of a Round", () => {
  it.each([
    ["an accepted recommendation", answered, []],
    ["a Question nobody answered", { ...answered, kind: null }, [["answers.0.kind", "Choose an answer."]]],
    ["an own answer left empty", { ...answered, kind: "own", text: "  " }, [["answers.0.text", "Write your answer."]]],
    [
      "a note that is too long",
      { ...answered, note: "x".repeat(10_001) },
      [["answers.0.note", "Keep it under 10,000 characters."]],
    ],
  ])("names the field to fix for %s", async (_what, answer, errors) => {
    expect(await errorsOf(answer)).toEqual(errors);
  });
});
