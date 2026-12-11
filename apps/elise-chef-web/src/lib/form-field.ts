import type { AnyFieldApi } from "@tanstack/react-form";
import { Option, Schema } from "effect";

const readIssue = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }));

export const fieldMessage = (field: AnyFieldApi): string | undefined =>
  Option.getOrUndefined(readIssue(field.state.meta.errors[0]))?.message;

export const fieldErrorId = (id: string) => `${id}-error`;

export const fieldAria = (message: string | undefined, id: string) => ({
  id,
  "aria-invalid": message === undefined ? undefined : true,
  "aria-describedby": message === undefined ? undefined : fieldErrorId(id),
});
