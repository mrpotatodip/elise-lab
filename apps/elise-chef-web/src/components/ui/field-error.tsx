import { fieldErrorId } from "#/lib/form-field";

type FieldErrorProps = { id: string; message: string | undefined };

export function FieldError({ id, message }: FieldErrorProps) {
  if (!message) return null;
  return (
    <p id={fieldErrorId(id)} role="alert" className="text-xs text-destructive">
      {message}
    </p>
  );
}
