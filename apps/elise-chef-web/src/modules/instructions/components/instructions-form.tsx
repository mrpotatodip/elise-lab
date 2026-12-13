import type { ChefInstructions } from "@repo/contracts/chef";
import { useForm } from "@tanstack/react-form";
import { Button } from "#/components/ui/button";
import { Badge } from "#/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "#/components/ui/card";
import { FieldError } from "#/components/ui/field-error";
import { Textarea } from "#/components/ui/textarea";
import { fieldAria, fieldMessage } from "#/lib/form-field";
import { useInstructionsActions } from "../hooks/use-instructions-actions";
import { InstructionsFormSchema } from "../schemas/instructions-schemas";

const LABELS = {
  grill: { title: "Grill", when: "Sent when a Session starts, for each submitted Round and for Keep going." },
  spec: { title: "Spec", when: "Sent for Make spec." },
  tickets: { title: "Tickets", when: "Sent for Make tickets." },
} satisfies Record<ChefInstructions["kind"], { title: string; when: string }>;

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
  const id = `instructions-${kind}`;

  return (
    <Card aria-labelledby={`${id}-title`}>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle id={`${id}-title`}>{title}</CardTitle>
          <Badge variant={isDefault ? "neutral" : "info"}>{isDefault ? "Default" : "Changed by you"}</Badge>
        </div>
        <CardDescription>{when}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          noValidate
          className="flex flex-col gap-4"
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
      </CardContent>
    </Card>
  );
}
