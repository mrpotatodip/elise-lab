import type { ChefAnswerKindValue, ChefQuestion } from "@repo/contracts/chef";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { FieldError } from "#/components/ui/field-error";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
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
      <CardHeader>
        <CardTitle>
          <span className="mr-2 font-mono text-xs font-normal text-muted-foreground">{question.id}</span>
          {question.title}
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5">
        {question.body ? <Markdown>{question.body}</Markdown> : null}
        <div className="grid gap-1.5 rounded-lg border bg-muted/50 px-4 py-3 text-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Recommendation</p>
          <Markdown>{question.recommendation}</Markdown>
        </div>
        <div className="grid gap-2">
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
        </div>
        {kind.value === "own" ? (
          <div className="grid gap-2">
            <Label htmlFor={ids.text}>Your answer</Label>
            <Textarea
              {...fieldAria(text.message, ids.text)}
              aria-label={`Your own answer to ${question.id}`}
              placeholder="Say what you want instead"
              value={text.value}
              onChange={(event) => text.onChange(event.target.value)}
            />
            <FieldError id={ids.text} message={text.message} />
          </div>
        ) : null}
        <div className="grid gap-2">
          <Label htmlFor={ids.note}>Anything to add? (optional)</Label>
          <Input
            {...fieldAria(note.message, ids.note)}
            aria-label={`Note on ${question.id}`}
            placeholder="A note the agent should read with your answer"
            value={note.value}
            onChange={(event) => note.onChange(event.target.value)}
          />
          <FieldError id={ids.note} message={note.message} />
        </div>
      </CardContent>
    </Card>
  );
}
