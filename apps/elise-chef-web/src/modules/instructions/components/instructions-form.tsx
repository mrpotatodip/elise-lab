import type { ChefInstructions } from "@repo/contracts/chef";
import { useForm } from "@tanstack/react-form";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { FieldError } from "#/components/ui/field-error";
import { Textarea } from "#/components/ui/textarea";
import { fieldAria, fieldMessage } from "#/lib/form-field";
import { useInstructionsActions } from "../hooks/use-instructions-actions";
import { InstructionsFormSchema } from "../schemas/instructions-schemas";

const LABELS: Record<ChefInstructions["kind"], { title: string; when: string }> = {
  grill: { title: "Grill", when: "Sent when a Session starts, for each submitted Round and for Keep going." },
  spec: { title: "Spec", when: "Sent for Make spec." },
  tickets: { title: "Tickets", when: "Sent for Make tickets." },
};

type InstructionsFormProps = { instructions: ChefInstructions };

export function InstructionsForm({ instructions }: InstructionsFormProps) {
  const { kind, body, isDefault } = instructions;
  const { saveInstructions, resetInstructions } = useInstructionsActions(kind);
  const form = useForm({
    defaultValues: { body },
    validators: { onSubmit: InstructionsFormSchema },
    onSubmit: async ({ value }) => {
      await saveInstructions.mutateAsync(value.body).catch(() => {});
    },
  });
  const { title, when } = LABELS[kind];
  const failed = saveInstructions.error ?? resetInstructions.error;
  const id = `instructions-${kind}`;

  return (
    <Card aria-labelledby={`${id}-title`}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={`${id}-title`} className="text-sm font-semibold">
          {title}
        </h2>
        <p className="text-xs text-muted-foreground">{isDefault ? "Default" : "Changed by you"}</p>
      </div>
      <p className="text-sm text-muted-foreground">{when}</p>
      <form
        noValidate
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="body">
          {(field) => (
            <>
              <Textarea
                {...fieldAria(fieldMessage(field), id)}
                aria-label={`${title} instructions`}
                className="min-h-56 font-mono text-[13px] md:text-[13px]"
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
              />
              <FieldError id={id} message={fieldMessage(field)} />
            </>
          )}
        </form.Field>
        {failed ? (
          <p role="alert" className="text-sm text-destructive">
            {failed.message}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <form.Subscribe selector={(state) => state.values.body === body}>
            {(unchanged) => (
              <Button type="submit" disabled={unchanged || saveInstructions.isPending}>
                Save
              </Button>
            )}
          </form.Subscribe>
          <Button
            variant="outline"
            disabled={isDefault || resetInstructions.isPending}
            onClick={() => resetInstructions.mutate()}
          >
            Reset to default
          </Button>
        </div>
      </form>
    </Card>
  );
}
