import { useState } from "react";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, Plus } from "lucide-react";
import { toast } from "sonner";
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
  DialogTrigger,
} from "#/components/ui/dialog";
import { FieldError } from "#/components/ui/field-error";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { fieldAria, fieldMessage, focusFirstInvalidField } from "#/lib/form-field";
import { toastWriteProblem } from "#/lib/write-toast";
import { PlanLimitNotice } from "#/modules/plan";
import { CopyCommand } from "#/modules/shared";
import { createRunner } from "../api";
import { RUNNER_LOGIN_COMMAND, RUNNER_SKILL_INSTALL_COMMAND } from "../constants";
import { runnerKeys } from "../hooks";
import { RunnerDetailsSchema, type CreatedRunner, type RunnerDetails } from "../schemas";
import { runnerWhen } from "../utils";

const NAME_ID = "runner-name";
const NAME_HELP_ID = "runner-name-help";

export function RunnerAddDialog() {
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<CreatedRunner | null>(null);
  const queryClient = useQueryClient();

  const add = useMutation({
    mutationFn: (input: RunnerDetails) => createRunner({ data: input }),
    onSuccess: async (runner) => {
      setCreated(runner);
      await queryClient.invalidateQueries({ queryKey: runnerKeys.list() });
    },
    onError: (error) => toastWriteProblem("We couldn't make the code.", error),
  });

  const form = useForm({
    defaultValues: { name: "" },
    validators: { onSubmit: RunnerDetailsSchema },
    onSubmit: ({ value }) => add.mutate({ name: value.name.trim() }),
    onSubmitInvalid: focusFirstInvalidField,
  });

  const reset = (next: boolean) => {
    setOpen(next);
    if (!next) {
      form.reset();
      add.reset();
      setCreated(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <Plus className="size-3.5" />
        Add a runner
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a runner</DialogTitle>
          <DialogDescription>A runner is a computer that runs scans for this account.</DialogDescription>
        </DialogHeader>
        {created ? (
          <>
            <DialogBody className="grid gap-3">
              <p className="text-sm">
                On <span className="font-medium">{created.name}</span>, run{" "}
                <span className="font-mono">elise pair</span> followed by this code. It works once and expires at{" "}
                {runnerWhen(created.expiresAt, undefined)}.
              </p>
              <Label htmlFor="runner-code">Pairing code</Label>
              <Input
                id="runner-code"
                readOnly
                value={created.pairingCode}
                onFocus={(event) => event.target.select()}
                className="h-12 text-center font-mono text-2xl tracking-widest"
              />
              <p className="text-sm text-muted-foreground">
                We show it only once. If you lose it, remove this runner and add it again.
              </p>
            </DialogBody>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(created.pairingCode).then(() => toast.success("Code copied."));
                }}
              >
                <Copy className="size-3.5" />
                Copy code
              </Button>
              <Button onClick={() => reset(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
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
              <section className="grid gap-2">
                <h3 className="text-sm font-medium">On the computer, run this in a terminal</h3>
                <CopyCommand command={RUNNER_LOGIN_COMMAND} />
                <p className="text-xs text-muted-foreground">It opens this site so you can approve the computer.</p>
              </section>
              <section className="grid gap-2">
                <h3 className="text-sm font-medium">Do you use a coding agent such as Claude Code?</h3>
                <CopyCommand command={RUNNER_SKILL_INSTALL_COMMAND} />
                <p className="text-xs text-muted-foreground">Run this too, on the computer where the agent works.</p>
              </section>
              <section className="grid gap-4 border-t pt-6">
                <div className="grid gap-1">
                  <h3 className="text-sm font-medium">No browser there, such as CI or a container?</h3>
                  <p className="text-xs text-muted-foreground">
                    Make a pairing code instead. It works once and is good for 10 minutes.
                  </p>
                </div>
                <form.Field name="name">
                  {(field) => (
                    <div className="grid gap-2">
                      <Label htmlFor={NAME_ID}>What is this computer called?</Label>
                      <div className="flex items-center gap-3">
                        <Input
                          id={NAME_ID}
                          name={field.name}
                          type="text"
                          autoComplete="off"
                          placeholder="For example: Build server"
                          value={field.state.value}
                          onBlur={field.handleBlur}
                          onChange={(event) => field.handleChange(event.target.value)}
                          {...fieldAria(field, NAME_ID, NAME_HELP_ID)}
                        />
                        <DialogAction type="submit" variant="outline" pending={add.isPending}>
                          {add.isPending ? "Making the code…" : "Make a pairing code"}
                        </DialogAction>
                      </div>
                      {fieldMessage(field) ? (
                        <FieldError id={NAME_ID} message={fieldMessage(field)} />
                      ) : (
                        <p id={NAME_HELP_ID} className="text-xs text-muted-foreground">
                          Pick a name you will recognise in this list.
                        </p>
                      )}
                    </div>
                  )}
                </form.Field>
                <PlanLimitNotice error={add.error} />
              </section>
            </DialogBody>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>Close</DialogClose>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
