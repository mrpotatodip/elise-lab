import type { ReactNode } from "react";
import { useForm } from "@tanstack/react-form";
import { Button } from "#/components/ui/button";
import { FieldError } from "#/components/ui/field-error";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { isRefusedWithCode } from "#/lib/engine-failure";
import { fieldMessage, fieldMessageAria, focusFirstInvalidField } from "#/lib/form-field";
import { WRONG_PASSWORD_CODE } from "../constants";
import { PasswordAndCodeSchema } from "../schemas";

const refusalOf = (failed: Error | null) => {
  if (!failed) return { password: undefined, code: undefined };
  return isRefusedWithCode(failed, WRONG_PASSWORD_CODE)
    ? { password: failed.message, code: undefined }
    : { password: undefined, code: failed.message };
};

export function TwoFactorConfirmForm({
  idPrefix,
  submitLabel,
  variant,
  isPending,
  failed,
  onConfirm,
  children,
}: {
  idPrefix: string;
  submitLabel: string;
  variant?: "destructive";
  isPending: boolean;
  failed: Error | null;
  onConfirm: (input: typeof PasswordAndCodeSchema._output) => void;
  children?: ReactNode;
}) {
  const refusal = refusalOf(failed);
  const passwordId = `${idPrefix}-password`;
  const codeId = `${idPrefix}-code`;
  const form = useForm({
    defaultValues: { password: "", code: "" },
    validators: { onSubmit: PasswordAndCodeSchema },
    onSubmit: ({ value }) => onConfirm(value),
    onSubmitInvalid: focusFirstInvalidField,
  });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
      className="grid max-w-sm gap-4"
    >
      {children}
      <form.Field name="password">
        {(field) => {
          const message = fieldMessage(field) ?? refusal.password;
          return (
            <div className="grid gap-2">
              <Label htmlFor={passwordId}>Your password</Label>
              <Input
                id={passwordId}
                name={field.name}
                type="password"
                autoComplete="current-password"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                {...fieldMessageAria(message, passwordId)}
              />
              <FieldError id={passwordId} message={message} />
            </div>
          );
        }}
      </form.Field>
      <form.Field name="code">
        {(field) => {
          const message = fieldMessage(field) ?? refusal.code;
          return (
            <div className="grid gap-2">
              <Label htmlFor={codeId}>Code from your Authenticator app, or a Backup code</Label>
              <Input
                id={codeId}
                name={field.name}
                autoComplete="one-time-code"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                {...fieldMessageAria(message, codeId)}
              />
              <FieldError id={codeId} message={message} />
            </div>
          );
        }}
      </form.Field>
      <Button type="submit" variant={variant} disabled={isPending}>
        {isPending ? "Please wait…" : submitLabel}
      </Button>
    </form>
  );
}
