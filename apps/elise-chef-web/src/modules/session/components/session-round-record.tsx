import type { ChefAnswer, ChefQuestion, ChefRound } from "@repo/contracts/chef";
import { Card } from "#/components/ui/card";

const answerText = (question: ChefQuestion, answer: ChefAnswer | undefined) => {
  if (!answer) return "No answer yet";
  if (answer.kind === "defer") return "Asked to be asked later";
  return answer.kind === "own" ? answer.text : question.recommendation;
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
              <dd className="whitespace-pre-wrap">{answerText(question, answer)}</dd>
              {answer?.note ? <dd className="text-muted-foreground">Note: {answer.note}</dd> : null}
            </div>
          );
        })}
      </dl>
      {round.comment ? <p className="text-sm text-muted-foreground">Comment: {round.comment}</p> : null}
    </Card>
  );
}
