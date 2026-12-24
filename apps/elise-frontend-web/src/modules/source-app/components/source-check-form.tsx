import { useForm } from "@tanstack/react-form";
import { Link } from "@tanstack/react-router";
import { Button } from "#/components/ui/button";
import { FieldError } from "#/components/ui/field-error";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "#/components/ui/select";
import { fieldAria, fieldMessage, focusFirstInvalidField } from "#/lib/form-field";
import { runnerPickable, runnerShownState, type Runner } from "#/modules/runner";
import { SOURCE_APP_COPY, SOURCE_CAP_HELP_ID } from "../constants";
import { SourceCheckFormSchema, type SourceRepoCheck } from "../schemas";
import { sourceCheckCapOf, sourceCheckCapText, startingRunnerId } from "../utils";

type SourceCheckFormProps = {
  repo: string;
  check: SourceRepoCheck | null;
  runners: Runner[];
  nowMs: number;
  busy: boolean;
  saving: boolean;
  onSave: (choice: { runnerId: string; budgetCapUsd: number }) => void;
  children: React.ReactNode;
};

export function SourceCheckForm({ repo, check, runners, nowMs, busy, saving, onSave, children }: SourceCheckFormProps) {
  const on = check?.enabled === true;
  const runnerInput = `runner-${repo}`;
  const capInput = `cap-${repo}`;
  const items = runners.filter(runnerPickable).map((runner) => ({
    value: runner.id,
    label: runnerShownState(runner, nowMs) === "connected" ? runner.name : `${runner.name} (not running)`,
  }));
  const form = useForm({
    defaultValues: { runnerId: startingRunnerId(check, runners, nowMs), cap: sourceCheckCapText(check?.budgetCapUsd) },
    validators: { onSubmit: SourceCheckFormSchema },
    onSubmit: ({ value }) => {
      const budgetCapUsd = sourceCheckCapOf(value.cap);
      if (budgetCapUsd !== null) onSave({ runnerId: value.runnerId, budgetCapUsd });
    },
    onSubmitInvalid: focusFirstInvalidField,
  });

  if (items.length === 0)
    return (
      <p className="text-sm leading-relaxed text-muted-foreground">
        {SOURCE_APP_COPY.noRunner}{" "}
        <Link to="/settings/providers" className="text-foreground underline underline-offset-4">
          {SOURCE_APP_COPY.connectRunner}
        </Link>
      </p>
    );

  return (
    <form
      noValidate
      aria-label={`Pull request check for ${repo}`}
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
      className="grid gap-2"
    >
      <div className="flex flex-wrap items-end gap-3">
        <form.Field name="runnerId">
          {(field) => (
            <div className="grid w-64 gap-2">
              <Label htmlFor={runnerInput}>{SOURCE_APP_COPY.runnerLabel}</Label>
              <Select
                value={field.state.value}
                items={items}
                onValueChange={(next) => next && field.handleChange(next)}
              >
                <SelectTrigger id={runnerInput}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </form.Field>
        <form.Field name="cap">
          {(field) => (
            <div className="grid w-44 gap-2">
              <Label htmlFor={capInput}>{SOURCE_APP_COPY.capLabel}</Label>
              <div className="relative">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground"
                >
                  $
                </span>
                <Input
                  id={capInput}
                  name={field.name}
                  inputMode="decimal"
                  autoComplete="off"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  className="pl-7 tabular-nums"
                  {...fieldAria(field, capInput, SOURCE_CAP_HELP_ID)}
                />
              </div>
            </div>
          )}
        </form.Field>
        <form.Subscribe selector={(state) => state.values}>
          {(values) => {
            const same =
              on && values.runnerId === check.runnerId && sourceCheckCapOf(values.cap) === check.budgetCapUsd;
            return (
              <Button type="submit" size="lg" disabled={busy || same}>
                {saving ? SOURCE_APP_COPY.saving : on ? SOURCE_APP_COPY.save : SOURCE_APP_COPY.turnOn}
              </Button>
            );
          }}
        </form.Subscribe>
        {children}
      </div>
      <form.Field name="cap">
        {(field) => <FieldError id={capInput} message={fieldMessage(field)} className="text-sm" />}
      </form.Field>
    </form>
  );
}
