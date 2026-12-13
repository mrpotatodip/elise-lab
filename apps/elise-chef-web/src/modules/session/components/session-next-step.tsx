import type { ChefActionValue, ChefSession } from "@repo/contracts/chef";
import { useForm } from "@tanstack/react-form";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { FieldError } from "#/components/ui/field-error";
import { Label } from "#/components/ui/label";
import { Textarea } from "#/components/ui/textarea";
import { fieldAria, fieldMessage } from "#/lib/form-field";
import { useSessionActions } from "../hooks/use-session-actions";
import { SessionNoteSchema } from "../schemas/session-schemas";

type NextStepMeta = { action: ChefActionValue };

const WHY_GREYED = {
  waiting: null,
  working: "The agent is still working. The buttons come back when it has finished.",
  disconnected: "No agent is connected. Run `elise chef run` on your Mac.",
  none: "No agent is waiting. Ask it in the terminal to call wait_for_action.",
};

const stepOf = ({ actions, understood }: ChefSession) => {
  if (actions.includes("make_spec")) {
    return understood
      ? { title: "You confirmed the shared understanding.", press: "make_spec" as const, label: "Make spec" }
      : {
          title: "Do we have a shared understanding?",
          press: "make_spec" as const,
          label: "Yes, make the spec",
          keepGoing: "No, keep going",
        };
  }
  if (actions.includes("make_tickets")) {
    return { title: "The Spec is written.", press: "make_tickets" as const, label: "Make tickets" };
  }
  if (actions.includes("keep_going") && !understood) {
    return { title: "Some Decisions are still open.", keepGoing: "Keep going" };
  }
  return null;
};

type SessionNextStepProps = { session: ChefSession };

export function SessionNextStep({ session }: SessionNextStepProps) {
  const { sendAction } = useSessionActions(session.id);
  const defaultMeta: NextStepMeta = { action: "keep_going" };
  const form = useForm({
    defaultValues: { note: "" },
    validators: { onSubmit: SessionNoteSchema },
    onSubmitMeta: defaultMeta,
    canSubmitWhenInvalid: true,
    onSubmit: ({ value, meta: { action } }) =>
      sendAction.mutate({ action, note: action === "keep_going" ? value.note : undefined }),
  });
  const step = stepOf(session);
  if (!step) return null;
  const greyed = session.agent !== "waiting" || sendAction.isPending;
  const why = WHY_GREYED[session.agent];
  const send = (action: ChefActionValue) => void form.handleSubmit({ action });

  return (
    <Card aria-labelledby="next-step-title">
      <CardHeader>
        <CardTitle id="next-step-title">{step.title}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {step.keepGoing ? (
          <form.Field name="note">
            {(field) => (
              <div className="grid gap-2">
                <Label htmlFor="next-step-note">What is missing? (optional)</Label>
                <Textarea
                  {...fieldAria(fieldMessage(field), "next-step-note")}
                  aria-label="What is missing"
                  placeholder="Tell the agent what to look at next"
                  value={field.state.value}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                <FieldError id="next-step-note" message={fieldMessage(field)} />
              </div>
            )}
          </form.Field>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {step.press ? (
            <Button disabled={greyed} onClick={() => send(step.press)}>
              {step.label}
            </Button>
          ) : null}
          {step.keepGoing ? (
            <Button variant="outline" disabled={greyed} onClick={() => send("keep_going")}>
              {step.keepGoing}
            </Button>
          ) : null}
        </div>
        {why ? <p className="text-sm text-muted-foreground">{why}</p> : null}
      </CardContent>
    </Card>
  );
}
