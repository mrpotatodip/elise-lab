import { Schema } from "effect";

const count = new Intl.NumberFormat("en-US");

export const textUpTo = (max: number) =>
  Schema.String.pipe(Schema.maxLength(max, { message: () => `Keep it under ${count.format(max)} characters.` }));

export const requiredText = (max: number, missing: string) =>
  textUpTo(max).pipe(Schema.filter((value) => value.trim() !== "" || missing));
