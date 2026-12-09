import type { ChefAnswerKindValue, ChefQuestion } from "@repo/contracts/chef";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { Input } from "#/components/ui/input";
import { Textarea } from "#/components/ui/textarea";
import type { SessionDraftAnswer } from "../utils/session-draft";

const CHOICES: { kind: ChefAnswerKindValue; label: string }[] = [
  { kind: "accept", label: "Accept" },
  { kind: "own", label: "Write my own" },
  { kind: "defer", label: "Ask me later" },
];

type SessionQuestionCardProps = {
  question: ChefQuestion;
  answer: SessionDraftAnswer;
  onChange: (answer: SessionDraftAnswer) => void;
};

export function SessionQuestionCard({ question, answer, onChange }: SessionQuestionCardProps) {
  return (
    <Card>
      <h3 className="text-[15px] font-semibold">
        <span className="mr-2 text-muted-foreground">{question.id}</span>
        {question.title}
      </h3>
      {question.body ? <p className="whitespace-pre-wrap text-sm">{question.body}</p> : null}
      <div className="rounded-lg bg-muted px-3 py-2 text-sm">
        <p className="text-xs text-muted-foreground">Recommendation</p>
        <p className="whitespace-pre-wrap">{question.recommendation}</p>
      </div>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Your answer to {question.id}</legend>
        {CHOICES.map(({ kind, label }) => (
          <Button
            key={kind}
            variant={answer.kind === kind ? "default" : "outline"}
            aria-pressed={answer.kind === kind}
            onClick={() => onChange({ ...answer, kind })}
          >
            {label}
          </Button>
        ))}
      </fieldset>
      {answer.kind === "own" ? (
        <Textarea
          aria-label={`Your own answer to ${question.id}`}
          placeholder="Your answer"
          value={answer.text}
          onChange={(event) => onChange({ ...answer, text: event.target.value })}
        />
      ) : null}
      <Input
        aria-label={`Note on ${question.id}`}
        placeholder="Note (optional)"
        value={answer.note}
        onChange={(event) => onChange({ ...answer, note: event.target.value })}
      />
    </Card>
  );
}
