import type { ChefAnswer, ChefQuestion, ChefRound } from "@repo/contracts/chef";
import { AnswerText } from "#/components/ui/answer-text";
import { Card } from "#/components/ui/card";

const recordedAnswer = (question: ChefQuestion, answer: ChefAnswer | undefined) => {
  if (!answer) return { kind: "own" as const, text: "No answer yet" };
  if (answer.kind === "defer") return { kind: "own" as const, text: "Asked to be asked later" };
  if (answer.kind === "own") return { kind: answer.kind, text: answer.text ?? "" };
  return { kind: answer.kind, text: question.recommendation };
};

type SessionRoundRecordProps = { round: ChefRound };

export function SessionRoundRecord({ round }: SessionRoundRecordProps) {
  return (
    <Card>
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Round {round.number}</h2>
      <dl className="flex flex-col gap-3 text-sm">
        {round.questions.map((question) => {
          const answer = round.answers?.find(({ id }) => id === question.id);
          return (
            <div key={question.id}>
              <dt className="font-semibold">
                <span className="mr-2 text-muted-foreground">{question.id}</span>
                {question.title}
              </dt>
              <dd>
                <AnswerText answer={recordedAnswer(question, answer)} />
              </dd>
              {answer?.note ? <dd className="text-muted-foreground">Note: {answer.note}</dd> : null}
            </div>
          );
        })}
      </dl>
      {round.comment ? <p className="text-sm text-muted-foreground">Comment: {round.comment}</p> : null}
    </Card>
  );
}
