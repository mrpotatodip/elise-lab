import { fieldErrorId } from "#/lib/form-field";
import { cn } from "#/lib/utils";

type FieldErrorProps = {
  id: string;
  message: string | undefined;
  className?: string;
};

function FieldError({ id, message, className }: FieldErrorProps) {
  if (!message) return null;
  return (
    <p id={fieldErrorId(id)} role="alert" className={cn("text-xs text-status-danger", className)}>
      {message}
    </p>
  );
}

export { FieldError };
