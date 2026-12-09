import type { AddChefTicketBody, ChefDecision, ChefTicket } from "@repo/contracts/chef";
import { useForm } from "@tanstack/react-form";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { Button } from "#/components/ui/button";
import { Checkbox } from "#/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
import { FieldError } from "#/components/ui/field-error";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { Textarea } from "#/components/ui/textarea";
import { fieldAria, fieldMessage } from "#/lib/form-field";
import { TicketAddSchema } from "../schemas/ticket-schemas";

type TicketAddDialogProps = {
  tickets: readonly ChefTicket[];
  decisions: readonly ChefDecision[];
  onAdd: (body: AddChefTicketBody) => Promise<unknown>;
};

export function TicketAddDialog({ tickets, decisions, onAdd }: TicketAddDialogProps) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus />
        Add a Ticket
      </Button>
      <DialogContent>
        <TicketAddForm tickets={tickets} decisions={decisions} onAdd={onAdd} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

type TicketAddFormProps = TicketAddDialogProps & { onDone: () => void };

function TicketAddForm({ tickets, decisions, onAdd, onDone }: TicketAddFormProps) {
  const defaultValues: {
    title: string;
    description: string;
    criteria: string[];
    blockedBy: number[];
    decisions: string[];
  } = { title: "", description: "", criteria: [""], blockedBy: [], decisions: [] };
  const form = useForm({
    defaultValues,
    validators: { onSubmit: TicketAddSchema },
    onSubmit: async ({ value }) => {
      const body = {
        title: value.title.trim(),
        description: value.description.trim(),
        criteria: value.criteria.map((criterion) => criterion.trim()),
        blockedBy: value.blockedBy.toSorted((a, b) => a - b),
        decisions: value.decisions,
      };
      await onAdd(body).then(onDone, () => {});
    },
  });

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Add a Ticket</DialogTitle>
        <DialogDescription>
          You write this Ticket yourself, so it needs no agent. It joins the Spec's Tickets, open, in build order.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-5">
        <form.Field name="title">
          {(field) => (
            <div className="grid gap-2">
              <Label htmlFor="ticket-title">What is the Ticket called?</Label>
              <Input
                {...fieldAria(fieldMessage(field), "ticket-title")}
                placeholder="Rename the thing"
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
              />
              <FieldError id="ticket-title" message={fieldMessage(field)} />
            </div>
          )}
        </form.Field>
        <form.Field name="description">
          {(field) => (
            <div className="grid gap-2">
              <Label htmlFor="ticket-description">What should be built? (markdown, optional)</Label>
              <Textarea
                {...fieldAria(fieldMessage(field), "ticket-description")}
                className="min-h-28"
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
              />
              <FieldError id="ticket-description" message={fieldMessage(field)} />
            </div>
          )}
        </form.Field>
        <form.Field name="criteria" mode="array">
          {(criteria) => (
            <fieldset className="grid gap-2" {...fieldAria(fieldMessage(criteria), "ticket-criteria")}>
              <legend className="mb-2 text-sm font-medium">How will we know it is done?</legend>
              {criteria.state.value.map((_, index) => (
                // oxlint-disable-next-line react/no-array-index-key
                <form.Field key={index} name={`criteria[${index}]`}>
                  {(criterion) => (
                    <div className="grid gap-1">
                      <div className="flex items-center gap-2">
                        <Input
                          {...fieldAria(fieldMessage(criterion), `ticket-criterion-${index}`)}
                          aria-label={`Acceptance criterion ${index + 1}`}
                          placeholder="It is renamed everywhere"
                          value={criterion.state.value}
                          onChange={(event) => criterion.handleChange(event.target.value)}
                        />
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove criterion ${index + 1}`}
                          disabled={criteria.state.value.length === 1}
                          onClick={() => criteria.removeValue(index)}
                        >
                          <X />
                        </Button>
                      </div>
                      <FieldError id={`ticket-criterion-${index}`} message={fieldMessage(criterion)} />
                    </div>
                  )}
                </form.Field>
              ))}
              <FieldError id="ticket-criteria" message={fieldMessage(criteria)} />
              <Button variant="outline" size="sm" className="w-fit" onClick={() => criteria.pushValue("")}>
                <Plus />
                Add a criterion
              </Button>
            </fieldset>
          )}
        </form.Field>
        <form.Field name="blockedBy">
          {(field) => (
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">Which Tickets must be done first? (optional)</legend>
              {tickets.length === 0 ? (
                <p className="text-sm text-muted-foreground">There are no other Tickets yet.</p>
              ) : (
                <div className="grid max-h-40 gap-2 overflow-y-auto rounded-lg border bg-background/60 p-3">
                  {tickets.map((ticket) => (
                    <label key={ticket.number} className="flex items-start gap-2 text-sm">
                      <Checkbox
                        checked={field.state.value.includes(ticket.number)}
                        onCheckedChange={(checked) =>
                          field.handleChange(
                            checked
                              ? [...field.state.value, ticket.number]
                              : field.state.value.filter((number) => number !== ticket.number),
                          )
                        }
                      />
                      <span>
                        <span className="mr-2 font-mono text-xs text-muted-foreground">#{ticket.number}</span>
                        {ticket.title}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
          )}
        </form.Field>
        <form.Field name="decisions">
          {(field) => (
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">Which Decisions does it carry out? (optional)</legend>
              {decisions.length === 0 ? (
                <p className="text-sm text-muted-foreground">The Session has no Decisions yet.</p>
              ) : (
                <div className="grid max-h-40 gap-2 overflow-y-auto rounded-lg border bg-background/60 p-3">
                  {decisions.map((decision) => (
                    <label key={decision.id} className="flex items-start gap-2 text-sm">
                      <Checkbox
                        checked={field.state.value.includes(decision.id)}
                        onCheckedChange={(checked) =>
                          field.handleChange(
                            checked
                              ? [...field.state.value, decision.id]
                              : field.state.value.filter((id) => id !== decision.id),
                          )
                        }
                      />
                      <span>
                        <span className="mr-2 font-mono text-xs text-muted-foreground">{decision.id}</span>
                        {decision.title}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
          )}
        </form.Field>
      </DialogBody>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(submitting) => (
            <Button type="submit" disabled={submitting}>
              {submitting ? "Adding…" : "Add Ticket"}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
}
