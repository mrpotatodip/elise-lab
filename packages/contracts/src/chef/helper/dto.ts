import { Schema } from "effect";
import { ChefCodebaseSchema } from "../session";

export const ChefHelperSchema = Schema.Struct({
  id: Schema.UUID,
  name: Schema.String,
  connected: Schema.Boolean,
  protocol: Schema.Int,
  checkouts: Schema.Array(ChefCodebaseSchema),
});

export const ChefHelpersResponseSchema = Schema.Struct({ data: Schema.Array(ChefHelperSchema), error: Schema.Null });

export type ChefHelper = Schema.Schema.Type<typeof ChefHelperSchema>;
export type ChefHelpersResponse = Schema.Schema.Type<typeof ChefHelpersResponseSchema>;
