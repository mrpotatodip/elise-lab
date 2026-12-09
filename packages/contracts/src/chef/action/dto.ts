import { Schema } from "effect";
import { CHEF_TEXT_MAX } from "../constants";
import { CHEF_ACTION_VALUES } from "../enums";

export const ChefActionBodySchema = Schema.Struct({
  action: Schema.Literal(...CHEF_ACTION_VALUES),
  note: Schema.optional(Schema.String.pipe(Schema.maxLength(CHEF_TEXT_MAX))),
});

export type ChefActionBody = Schema.Schema.Type<typeof ChefActionBodySchema>;
