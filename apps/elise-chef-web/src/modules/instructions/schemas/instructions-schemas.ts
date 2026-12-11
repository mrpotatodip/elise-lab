import { CHEF_INSTRUCTIONS_MAX } from "@repo/contracts/chef";
import { Schema } from "effect";
import { requiredText } from "#/lib/form-schema";

export const InstructionsFormSchema = Schema.standardSchemaV1(
  Schema.Struct({
    body: requiredText(CHEF_INSTRUCTIONS_MAX, "Write the instructions, or reset them to the default."),
  }),
);
