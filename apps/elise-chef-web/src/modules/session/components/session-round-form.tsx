import type { ChefRound } from "@repo/contracts/chef";
import { useForm } from "@tanstack/react-form";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "#/components/ui/card";
import { FieldError } from "#/components/ui/field-error";
import { Textarea } from "#/components/ui/textarea";
import { fieldAria, fieldMessage } from "#/lib/form-field";
import { useSessionActions } from "../hooks/use-session-actions";
import { SessionDraftSchema } from "../schemas/session-schemas";
import { emptyDraft, submitBodyOf } from "../utils/session-draft";
import { SessionQuestionCard } from "./session-question-card";

type SessionRoundFormProps = { sessionId: string; round: ChefRound };

export function SessionRoundForm({ sessionId, round }: SessionRoundFormProps) {
  const { submitRound } = useSessionActions(sessionId);
  const form = useForm({
    defaultValues: emptyDraft(round.questions),
    validators: { onSubmit: SessionDraftSchema },
    canSubmitWhenInvalid: true,
    onSubmit: async ({ value }) => {
      const body = submitBodyOf(value);
      if (body) await submitRound.mutateAsync({ round: round.number, body }).catch(() => {});
    },
  });

  return (
    <form
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Round {round.number}</h2>
      {round.questions.map((question, index) => (
        <form.Field key={question.id} name={`answers[${index}].kind`}>
          {(kind) => (
            <form.Field name={`answers[${index}].text`}>
              {(text) => (
                <form.Field name={`answers[${index}].note`}>
                  {(note) => (
                    <SessionQuestionCard
                      question={question}
                      kind={{
                        value: kind.state.value,
                        message: fieldMessage(kind),
                        onChange: (value) => {
                          kind.handleChange(value);
                          text.handleChange(text.state.value);
                        },
                      }}
                      text={{ value: text.state.value, message: fieldMessage(text), onChange: text.handleChange }}
                      note={{ value: note.state.value, message: fieldMessage(note), onChange: note.handleChange }}
                    />
                  )}
                </form.Field>
              )}
            </form.Field>
          )}
        </form.Field>
      ))}
      <form.Field name="comment">
        {(field) => (
          <Card>
            <CardHeader>
              <CardTitle>Comment on the whole Round</CardTitle>
              <CardDescription>Optional. The agent reads it with your Answers.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2">
              <Textarea
                {...fieldAria(fieldMessage(field), "round-comment")}
                aria-label="Comment on the whole Round"
                placeholder="Anything that applies to every question"
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
              />
              <FieldError id="round-comment" message={fieldMessage(field)} />
            </CardContent>
          </Card>
        )}
      </form.Field>
      <div className="flex justify-end">
        <Button type="submit" disabled={submitRound.isPending}>
          {submitRound.isPending ? "Submitting…" : "Submit round"}
        </Button>
      </div>
    </form>
  );
}
