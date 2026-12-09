import type { ChefRound } from "@repo/contracts/chef";
import { useForm } from "@tanstack/react-form";
import { Button } from "#/components/ui/button";
import { Textarea } from "#/components/ui/textarea";
import { useSessionActions } from "../hooks/use-session-actions";
import { emptyDraft, submitBodyOf } from "../utils/session-draft";
import { SessionQuestionCard } from "./session-question-card";

type SessionRoundFormProps = { sessionId: string; round: ChefRound };

export function SessionRoundForm({ sessionId, round }: SessionRoundFormProps) {
  const { submitRound } = useSessionActions(sessionId);
  const form = useForm({
    defaultValues: emptyDraft(round.questions),
    onSubmit: async ({ value }) => {
      const body = submitBodyOf(value);
      if (body) await submitRound.mutateAsync({ round: round.number, body }).catch(() => {});
    },
  });

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Round {round.number}</h2>
      {round.questions.map((question, index) => (
        <form.Field key={question.id} name={`answers[${index}]`}>
          {(field) => (
            <SessionQuestionCard question={question} answer={field.state.value} onChange={field.handleChange} />
          )}
        </form.Field>
      ))}
      <form.Field name="comment">
        {(field) => (
          <Textarea
            aria-label="Comment on the whole Round"
            placeholder="Comment on the whole Round (optional)"
            value={field.state.value}
            onChange={(event) => field.handleChange(event.target.value)}
          />
        )}
      </form.Field>
      {submitRound.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {submitRound.error.message}
        </p>
      ) : null}
      <form.Subscribe selector={(state) => submitBodyOf(state.values) !== null}>
        {(ready) => (
          <Button type="submit" className="self-start" disabled={!ready || submitRound.isPending}>
            Submit round
          </Button>
        )}
      </form.Subscribe>
    </form>
  );
}
