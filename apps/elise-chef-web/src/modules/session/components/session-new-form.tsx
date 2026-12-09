import { useForm } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "#/components/ui/card";
import { FieldError } from "#/components/ui/field-error";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "#/components/ui/select";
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
    <Card>
      <CardHeader>
        <CardTitle>New Session</CardTitle>
        <CardDescription>Pick a Codebase on a connected Mac and say what you want to plan.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <form.Field name="codebase">
            {(field) => (
              <div className="grid gap-2">
                <Label htmlFor="session-codebase">Which Codebase?</Label>
                <Select
                  disabled={choices.length === 0}
                  items={choices.map((choice) => ({ value: choice.key, label: choice.path }))}
                  value={field.state.value || choices[0]?.key || null}
                  onValueChange={(value) => field.handleChange(value ?? "")}
                >
                  <SelectTrigger id="session-codebase" aria-label="Codebase">
                    <SelectValue placeholder="No Codebase: no agent is connected" />
                  </SelectTrigger>
                  <SelectContent>
                    {choices.map((choice) => (
                      <SelectItem key={choice.key} value={choice.key}>
                        {choice.path}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </form.Field>
          <form.Field name="topic">
            {(field) => (
              <div className="grid gap-2">
                <Label htmlFor="session-topic">What do you want to plan?</Label>
                <Input
                  {...fieldAria(fieldMessage(field), "session-topic")}
                  placeholder="Add a thing to the api"
                  value={field.state.value}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                <FieldError id="session-topic" message={fieldMessage(field)} />
              </div>
            )}
          </form.Field>
          <div className="flex justify-end">
            <Button type="submit" disabled={choices.length === 0 || startSession.isPending}>
              {startSession.isPending ? "Starting…" : "Start Session"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
