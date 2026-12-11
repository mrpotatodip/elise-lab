import { Schema } from "effect";
import { CHEF_FAILURE_CODE_VALUES } from "../enums";

export const ChefFailureResponseSchema = Schema.Struct({
  data: Schema.Null,
  error: Schema.Struct({ code: Schema.Literal(...CHEF_FAILURE_CODE_VALUES), message: Schema.String }),
});

export type ChefFailureResponse = Schema.Schema.Type<typeof ChefFailureResponseSchema>;
