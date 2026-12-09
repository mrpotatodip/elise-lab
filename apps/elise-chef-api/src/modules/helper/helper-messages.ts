import { ChefCodebaseSchema } from "@repo/contracts/chef";
import { Schema } from "effect";

export const HelperJobSchema = Schema.Struct({
  type: Schema.Literal("job"),
  sessionId: Schema.String,
  resume: Schema.Boolean,
  path: Schema.String,
  glossaries: Schema.Array(Schema.String),
  instructions: Schema.String,
  message: Schema.String,
});

export const HELPER_CHECKOUTS_MAX = 1000;

export const HelperMessageSchema = Schema.parseJson(
  Schema.Union(
    Schema.Struct({
      type: Schema.Literal("checkouts"),
      checkouts: Schema.Array(ChefCodebaseSchema).pipe(Schema.maxItems(HELPER_CHECKOUTS_MAX)),
      running: Schema.optional(Schema.Array(Schema.UUID).pipe(Schema.maxItems(HELPER_CHECKOUTS_MAX))),
    }),
    Schema.Struct({ type: Schema.Literal("job_done"), sessionId: Schema.UUID }),
    Schema.Struct({
      type: Schema.Literal("job_failed"),
      sessionId: Schema.UUID,
      message: Schema.String,
    }),
  ),
);

export type HelperJob = Schema.Schema.Type<typeof HelperJobSchema>;
