import { useRef, type RefObject } from "react";
import { useForm } from "@tanstack/react-form";
import { Button } from "#/components/ui/button";
import {
  Dialog,
  DialogAction,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
import { FieldError } from "#/components/ui/field-error";
import { Label } from "#/components/ui/label";
import { Textarea } from "#/components/ui/textarea";
import { fieldAria, fieldMessage } from "#/lib/form-field";
import { DismissalDetailsSchema } from "../schemas";

type FindingDismissDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  findingTitle: string;
  count?: number;
  pending: boolean;
  finalFocus?: RefObject<HTMLElement | null>;
  onConfirm: (note: string) => void;
};

type DismissFormProps = Pick<FindingDismissDialogProps, "findingTitle" | "count" | "pending" | "onConfirm">;

function DismissForm({ findingTitle, count = 1, pending, onConfirm }: DismissFormProps) {
  const noteField = useRef<HTMLTextAreaElement>(null);
  const form = useForm({
    defaultValues: { note: "" },
    validators: { onSubmit: DismissalDetailsSchema },
    onSubmit: ({ value }) => onConfirm(value.note.trim()),
    onSubmitInvalid: () => noteField.current?.focus(),
  });

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <DialogBody className="grid content-start gap-6">
        <p className="rounded-lg border bg-muted/50 px-4 py-3 text-sm leading-relaxed">
          <span className="font-medium">{findingTitle}</span>
        </p>
        <form.Field name="note">
          {(field) => (
            <div className="grid gap-2">
              <Label htmlFor="dismiss-note">What did you check?</Label>
              <Textarea
                id="dismiss-note"
                ref={noteField}
                name={field.name}
                rows={4}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                placeholder="For example: the gateway removes this header before a request reaches the app."
                {...fieldAria(field, "dismiss-note", "dismiss-note-help")}
              />
              {fieldMessage(field) ? (
                <FieldError id="dismiss-note" message={fieldMessage(field)} />
              ) : (
                <p id="dismiss-note-help" className="text-xs text-muted-foreground">
                  Everyone on the account can read this. It is saved with your name.
                </p>
              )}
            </div>
          )}
        </form.Field>
      </DialogBody>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <DialogAction type="submit" pending={pending}>
          {pending ? "Saving…" : count > 1 ? `Mark ${count} false positives` : "Mark false positive"}
        </DialogAction>
      </DialogFooter>
    </form>
  );
}

export function FindingDismissDialog({ open, onOpenChange, finalFocus, ...form }: FindingDismissDialogProps) {
  const { count = 1 } = form;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>
            {count > 1 ? `Mark ${count} findings as false positives?` : "Mark as a false positive?"}
          </DialogTitle>
          <DialogDescription>
            {count > 1
              ? "Say what you checked. The same note is saved on each finding."
              : "Say what you checked before you dismiss it, so the next person can see why."}
          </DialogDescription>
        </DialogHeader>
        <DismissForm {...form} />
      </DialogContent>
    </Dialog>
  );
}
