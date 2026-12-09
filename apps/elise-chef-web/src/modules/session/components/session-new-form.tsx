import { useForm } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { FieldError } from "#/components/ui/field-error";
import { Input } from "#/components/ui/input";
import { Select } from "#/components/ui/select";
import { fieldAria, fieldMessage } from "#/lib/form-field";
import { useHelpers } from "#/modules/helper";
import { useSessionStartActions } from "../hooks/use-session-actions";
import { SessionNewSchema } from "../schemas/session-schemas";

export function SessionNewForm() {
  const navigate = useNavigate();
  const helpers = useHelpers() ?? [];
  const choices = helpers
    .filter((helper) => helper.connected)
    .flatMap((helper) =>
      helper.checkouts.map(({ path }) => ({ key: `${helper.id} ${path}`, helperId: helper.id, path })),
    );
  const { startSession } = useSessionStartActions();
  const form = useForm({
    defaultValues: { codebase: "", topic: "" },
    validators: { onSubmit: SessionNewSchema },
    onSubmit: async ({ value }) => {
      const choice = choices.find((candidate) => candidate.key === value.codebase) ?? choices[0];
      if (!choice) return;
      const body = { helperId: choice.helperId, path: choice.path, topic: value.topic.trim() };
      await startSession
        .mutateAsync(body, {
          onSuccess: ({ sessionId }) => navigate({ to: "/sessions/$sessionId", params: { sessionId } }),
        })
        .catch(() => {});
    },
  });

  return (
    <Card className="mt-6">
      <h2 className="text-sm font-semibold">New Session</h2>
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="codebase">
          {(field) => (
            <Select
              aria-label="Codebase"
              disabled={choices.length === 0}
              value={field.state.value}
              onChange={(event) => field.handleChange(event.target.value)}
            >
              {choices.length === 0 ? <option value="">No Codebase: no agent is connected</option> : null}
              {choices.map((choice) => (
                <option key={choice.key} value={choice.key}>
                  {choice.path}
                </option>
              ))}
            </Select>
          )}
        </form.Field>
        <form.Field name="topic">
          {(field) => (
            <div className="flex flex-col gap-1">
              <Input
                {...fieldAria(fieldMessage(field), "session-topic")}
                aria-label="Topic"
                placeholder="What do you want to plan?"
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
              />
              <FieldError id="session-topic" message={fieldMessage(field)} />
            </div>
          )}
        </form.Field>
        {startSession.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {startSession.error.message}
          </p>
        ) : null}
        <Button type="submit" className="self-start" disabled={choices.length === 0 || startSession.isPending}>
          New Session
        </Button>
      </form>
    </Card>
  );
}
