import type { ChefAnswerKindValue, ChefQuestion } from "@repo/contracts/chef";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { FieldError } from "#/components/ui/field-error";
import { Input } from "#/components/ui/input";
import { Markdown } from "#/components/ui/markdown";
import { Textarea } from "#/components/ui/textarea";
import { fieldAria } from "#/lib/form-field";

const CHOICES: { kind: ChefAnswerKindValue; label: string }[] = [
  { kind: "accept", label: "Accept" },
  { kind: "own", label: "Write my own" },
  { kind: "defer", label: "Ask me later" },
];

type DraftField<Value> = { value: Value; message: string | undefined; onChange: (value: Value) => void };

type SessionQuestionCardProps = {
  question: ChefQuestion;
  kind: DraftField<ChefAnswerKindValue | null>;
  text: DraftField<string>;
  note: DraftField<string>;
};

export function SessionQuestionCard({ question, kind, text, note }: SessionQuestionCardProps) {
  const ids = { kind: `${question.id}-kind`, text: `${question.id}-text`, note: `${question.id}-note` };

  return (
    <Card>
      <h3 className="text-[15px] font-semibold">
        <span className="mr-2 text-muted-foreground">{question.id}</span>
        {question.title}
      </h3>
      {question.body ? <Markdown>{question.body}</Markdown> : null}
      <div className="rounded-lg bg-muted px-3 py-2 text-sm">
        <p className="text-xs text-muted-foreground">Recommendation</p>
        <Markdown>{question.recommendation}</Markdown>
      </div>
      <fieldset className="flex flex-wrap gap-2" {...fieldAria(kind.message, ids.kind)}>
        <legend className="sr-only">Your answer to {question.id}</legend>
        {CHOICES.map((choice) => (
          <Button
            key={choice.kind}
            variant={kind.value === choice.kind ? "default" : "outline"}
            aria-pressed={kind.value === choice.kind}
            onClick={() => kind.onChange(choice.kind)}
          >
            {choice.label}
          </Button>
        ))}
      </fieldset>
      <FieldError id={ids.kind} message={kind.message} />
      {kind.value === "own" ? (
        <>
          <Textarea
            {...fieldAria(text.message, ids.text)}
            aria-label={`Your own answer to ${question.id}`}
            placeholder="Your answer"
            value={text.value}
            onChange={(event) => text.onChange(event.target.value)}
          />
          <FieldError id={ids.text} message={text.message} />
        </>
      ) : null}
      <Input
        {...fieldAria(note.message, ids.note)}
        aria-label={`Note on ${question.id}`}
        placeholder="Note (optional)"
        value={note.value}
        onChange={(event) => note.onChange(event.target.value)}
      />
      <FieldError id={ids.note} message={note.message} />
    </Card>
  );
}
