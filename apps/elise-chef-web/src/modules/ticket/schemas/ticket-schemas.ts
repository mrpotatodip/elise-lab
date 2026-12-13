import { CHEF_CRITERIA_MAX, CHEF_QUESTION_TITLE_MAX, CHEF_SPEC_BODY_MAX } from "@repo/contracts/chef";
import { Schema } from "effect";
import { requiredText, textUpTo } from "#/lib/form-schema";

const TicketAddFields = Schema.Struct({
  title: requiredText(CHEF_QUESTION_TITLE_MAX, "Give the Ticket a title."),
  description: textUpTo(CHEF_SPEC_BODY_MAX),
  criteria: Schema.mutable(
    Schema.Array(requiredText(CHEF_QUESTION_TITLE_MAX, "Write the criterion, or remove it.")),
  ).pipe(
    Schema.minItems(1, { message: () => "Add at least one acceptance criterion." }),
    Schema.maxItems(CHEF_CRITERIA_MAX, { message: () => `Keep it to ${CHEF_CRITERIA_MAX} criteria.` }),
  ),
  blockedBy: Schema.mutable(Schema.Array(Schema.Int)),
  decisions: Schema.mutable(Schema.Array(Schema.String)),
});

export const TicketAddSchema = Schema.standardSchemaV1(TicketAddFields);

export type TicketAddValues = typeof TicketAddFields.Type;
