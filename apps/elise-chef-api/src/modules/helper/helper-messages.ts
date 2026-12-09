import { ChefCodebaseSchema } from "@repo/contracts/chef";
import { Schema } from "effect";

// -----
// What goes over a helper's line. The Rust side is
// `apps/elise-runner-cli/core/src/chef/line.rs`; both test the job in
// `packages/contracts/fixtures/chef-helper/job.json`.
// -----
export type HelperJob = {
  type: "job";
  sessionId: string;
  // False for the job that opens the Claude session, true for every later one.
  resume: boolean;
  path: string;
  instructions: string;
  message: string;
};

export const HELPER_CHECKOUTS_MAX = 1000;

export const HelperMessageSchema = Schema.parseJson(
  Schema.Union(
    Schema.Struct({
      type: Schema.Literal("checkouts"),
      checkouts: Schema.Array(ChefCodebaseSchema).pipe(Schema.maxItems(HELPER_CHECKOUTS_MAX)),
      // Sent once per connection: the Sessions whose jobs this helper still runs.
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
