import { Schema } from "effect";
import { CHEF_INSTRUCTIONS_MAX } from "../constants";
import { CHEF_INSTRUCTIONS_KIND_VALUES } from "../enums";

export const ChefInstructionsSchema = Schema.Struct({
  kind: Schema.Literal(...CHEF_INSTRUCTIONS_KIND_VALUES),
  body: Schema.String,
  isDefault: Schema.Boolean,
});

export const ChefInstructionsResponseSchema = Schema.Struct({
  data: Schema.Array(ChefInstructionsSchema),
  error: Schema.Null,
});

export const SaveChefInstructionsBodySchema = Schema.Struct({
  body: Schema.String.pipe(Schema.pattern(/\S/), Schema.maxLength(CHEF_INSTRUCTIONS_MAX)),
});

export type ChefInstructions = Schema.Schema.Type<typeof ChefInstructionsSchema>;
export type ChefInstructionsResponse = Schema.Schema.Type<typeof ChefInstructionsResponseSchema>;
export type SaveChefInstructionsBody = Schema.Schema.Type<typeof SaveChefInstructionsBodySchema>;
